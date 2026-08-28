'use client';

import { useEffect, useId, useState } from 'react';
import { MAX_FOLDER_NAME_LENGTH } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { Modal, ModalActions } from '@/components/ui/modal';
import { Button, ErrorNote } from '@/components/ui/primitives';

/**
 * Naming a folder, and confirming the deletion of one.
 *
 * Both were `window.prompt` and `window.confirm` first. They worked, but they
 * are the browser's chrome rather than the application's: unstyled, differently
 * placed in every browser, and — for the confirm — impossible to word as
 * anything other than OK and Cancel, which is the least useful pair of labels a
 * destructive choice can have.
 *
 * Each dialog owns its own request, so a rejection from the API is answered
 * inside the dialog with the field still filled in, rather than closing and
 * reporting the failure somewhere else on the page.
 */

interface FolderNameDialogProps {
  open: boolean;
  /** Present when renaming; the field opens with it selected. */
  initialName?: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}

export function FolderNameDialog({ open, initialName, onSubmit, onClose }: FolderNameDialogProps) {
  const inputId = useId();
  const renaming = initialName !== undefined;

  const [name, setName] = useState(initialName ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Reopening starts from the current name, not from whatever was typed last.
  useEffect(() => {
    if (!open) return;
    setName(initialName ?? '');
    setError(null);
    setSaving(false);
  }, [open, initialName]);

  const trimmed = name.trim();
  const unchanged = renaming && trimmed === initialName;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!trimmed || unchanged || saving) return;

    setSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : renaming
            ? 'Could not rename that folder.'
            : 'Could not create that folder.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={renaming ? 'Rename folder' : 'New folder'}
      description={renaming ? undefined : 'It will be created where you are now.'}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={inputId} className="text-[13px] font-semibold text-ink">
            Folder name
          </label>
          <input
            id={inputId}
            // The dialog exists to collect this one value, so it takes focus.
            autoFocus
            value={name}
            maxLength={MAX_FOLDER_NAME_LENGTH}
            placeholder="Untitled folder"
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.target.select()}
            aria-invalid={error ? true : undefined}
            className="h-11 rounded-control border border-line-strong bg-surface px-3.5 text-sm text-ink transition-colors placeholder:text-faint focus:border-ink"
          />
        </div>

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <ModalActions>
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" loading={saving} disabled={!trimmed || unchanged}>
            {renaming ? 'Rename' : 'Create'}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  /** Says what will happen, never "OK". */
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setWorking(false);
  }, [open]);

  async function handleConfirm() {
    setWorking(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'That did not work. Try again.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={title} description={description}>
      {error ? <ErrorNote>{error}</ErrorNote> : null}

      <ModalActions>
        {/*
          Cancel is the focused control. The destructive button is reachable in
          one key press, but it is not the one Enter lands on.
        */}
        <Button type="button" variant="secondary" size="sm" autoFocus onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          loading={working}
          onClick={() => void handleConfirm()}
        >
          {confirmLabel}
        </Button>
      </ModalActions>
    </Modal>
  );
}
