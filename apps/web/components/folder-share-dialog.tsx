'use client';

import { useState } from 'react';
import type { FolderResource, ShareRole } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { useShares } from '@/lib/use-shares';
import { SharePanel } from '@/components/share-panel';
import { Modal, ModalActions } from '@/components/ui/modal';
import { Button, ErrorNote } from '@/components/ui/primitives';

/**
 * Sharing a folder.
 *
 * A folder link reaches everything inside it and nothing else, which is a
 * bigger decision than sharing one file — so it gets a dialog of its own rather
 * than a control tucked into a row, and the panel says plainly what an editor
 * would be able to do.
 */
export function FolderShareDialog({
  folder,
  onChanged,
  onClose,
}: {
  folder: FolderResource;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { shareFolder, setRole, revoke } = useShares();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, failure: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Share “${folder.name}”`}>
      <div className="flex flex-col gap-4">
        <SharePanel
          share={folder.share}
          label="folder"
          busy={busy}
          onCreate={(role: ShareRole) =>
            void run(() => shareFolder(folder.id, role), 'Could not create a link.')
          }
          onSetRole={(role: ShareRole) =>
            void run(
              () => (folder.share ? setRole(folder.share.id, role) : Promise.resolve()),
              'Could not change what the link allows.',
            )
          }
          onRevoke={() =>
            void run(
              () => (folder.share ? revoke(folder.share.id) : Promise.resolve()),
              'Could not turn the link off.',
            )
          }
        />

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <ModalActions>
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Done
          </Button>
        </ModalActions>
      </div>
    </Modal>
  );
}
