'use client';

import { useCallback, useEffect, useRef } from 'react';
import { cx } from '@/lib/cx';

/**
 * The one dialog in the app.
 *
 * Built on the native `<dialog>` element rather than on a div with a high
 * z-index, because the browser then supplies the parts that are tedious and
 * easy to get subtly wrong: the top layer (so nothing can ever paint over it),
 * the focus trap, inertness of the page behind, and Escape to dismiss.
 *
 * React state stays the single source of truth, so the native Escape close is
 * intercepted and routed back through `onClose` instead of letting the element
 * close itself out from under the state that opened it.
 */

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Sits under the title. Announced with it, so keep it to one sentence. */
  description?: React.ReactNode;
  children: React.ReactNode;
}

export function Modal({ open, onClose, title, description, children }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // The page behind a modal should not scroll under it.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  /*
    A click on the backdrop lands on the dialog element itself, since the
    backdrop is a pseudo-element and has no separate target. Comparing against
    the panel below is what tells the two apart.
  */
  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDialogElement>) => {
      if (event.target === dialogRef.current) onClose();
    },
    [onClose],
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="modal-title"
      onClick={handleClick}
      onCancel={(event) => {
        // Escape. Prevented so the element cannot close while `open` is still
        // true, which would leave the two out of step.
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
      className={cx(
        'm-auto w-[min(26rem,calc(100vw-2rem))] rounded-panel border border-line bg-surface p-0',
        'text-ink shadow-[0_24px_60px_-20px_rgb(23_22_15/0.35)]',
        'backdrop:bg-ink/25 backdrop:backdrop-blur-[2px]',
        'open:tile-in',
      )}
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1.5">
          <h2 id="modal-title" className="text-base font-semibold text-ink">
            {title}
          </h2>
          {description ? <p className="text-[13px] text-muted">{description}</p> : null}
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** The row of actions every dialog ends with. Confirm sits last, on the right. */
export function ModalActions({ children }: { children: React.ReactNode }) {
  return <div className="flex justify-end gap-2">{children}</div>;
}
