/**
 * Dragging a file onto a folder.
 *
 * A custom MIME type rather than `text/plain`, for one reason: the same drop
 * targets also accept files dragged in from the desktop, and the two must never
 * be confused. A browser puts `Files` in `dataTransfer.types` for an external
 * drag, and only our own drag carries this type — so each handler can tell in
 * one check whether it is looking at an upload or a move.
 */
export const FILE_MOVE_MIME = 'application/x-sfs-file-id';

export function startFileDrag(event: React.DragEvent, fileId: string): void {
  event.dataTransfer.setData(FILE_MOVE_MIME, fileId);
  event.dataTransfer.effectAllowed = 'move';
}

/** The dragged file's id, or null when this is not one of our drags. */
export function draggedFileId(event: React.DragEvent): string | null {
  return event.dataTransfer.getData(FILE_MOVE_MIME) || null;
}

/** Whether a drag in progress is a file being moved rather than an upload. */
export function isFileMove(event: React.DragEvent): boolean {
  return event.dataTransfer.types.includes(FILE_MOVE_MIME);
}

/** Whether a drag in progress is files coming in from outside the browser. */
export function isExternalUpload(event: React.DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}
