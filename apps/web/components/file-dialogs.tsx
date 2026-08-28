'use client';

import { useState } from 'react';
import { MAX_FILENAME_LENGTH, type FileResource, type ShareRole } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { useShares } from '@/lib/use-shares';
import { SharePanel } from '@/components/share-panel';
import { Modal, ModalActions } from '@/components/ui/modal';
import { Button, ErrorNote } from '@/components/ui/primitives';

/**
 * The two dialogs a file can open from its menu.
 *
 * Sharing is the same panel a folder uses — from the owner's side the decision
 * is identical, and only the sentence describing what a link reaches differs.
 */

export function FileShareDialog({
  file,
  onChanged,
  onClose,
}: {
  file: FileResource;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { shareFile, setRole, revoke } = useShares();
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
    <Modal open onClose={onClose} title={`Share “${file.filename}”`}>
      <div className="flex flex-col gap-4">
        <SharePanel
          share={file.share}
          label="file"
          busy={busy}
          onCreate={(role: ShareRole) =>
            void run(() => shareFile(file.id, role), 'Could not create a link.')
          }
          onSetRole={(role: ShareRole) =>
            void run(
              () => (file.share ? setRole(file.share.id, role) : Promise.resolve()),
              'Could not change what the link allows.',
            )
          }
          onRevoke={() =>
            void run(
              () => (file.share ? revoke(file.share.id) : Promise.resolve()),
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

export function RenameFileDialog({
  file,
  onSubmit,
  onClose,
}: {
  file: FileResource;
  onSubmit: (filename: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(file.filename);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const trimmed = name.trim();
  const unchanged = trimmed === file.filename;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!trimmed || unchanged || saving) return;

    setSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not rename that file.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Rename file">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rename-file" className="text-[13px] font-semibold text-ink">
            File name
          </label>
          <input
            id="rename-file"
            autoFocus
            value={name}
            maxLength={MAX_FILENAME_LENGTH}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => {
              // Selects the stem, not the extension: the extension has to keep
              // matching the file's real type, and the API refuses it if it
              // does not — so it is not the part anyone means to edit.
              const dot = event.target.value.lastIndexOf('.');
              event.target.setSelectionRange(0, dot > 0 ? dot : event.target.value.length);
            }}
            className="h-11 rounded-control border border-line-strong bg-surface px-3.5 text-sm text-ink transition-colors focus:border-ink"
          />
          <p className="text-[12px] text-faint">
            The extension has to keep matching what the file actually is.
          </p>
        </div>

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <ModalActions>
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" loading={saving} disabled={!trimmed || unchanged}>
            Rename
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
