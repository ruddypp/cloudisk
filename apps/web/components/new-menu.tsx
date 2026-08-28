'use client';

import { useRef } from 'react';
import { ALLOWED_MIME_TYPES, type FileVisibility } from '@sfs/contracts';
import { screenFile, type RejectedFile } from '@/lib/upload-manager';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu';
import { NewFolderIcon, PlusIcon, UploadFolderIcon, UploadIcon } from '@/components/icons';
import { Button } from '@/components/ui/primitives';

/**
 * The New button.
 *
 * One control that starts everything a person can put into this screen, which
 * is the arrangement Drive uses and the reason its sidebar does not need three
 * buttons competing for the same corner.
 *
 * "Upload folder" uses `webkitdirectory`, a non-standard attribute that every
 * current browser implements. Each picked file carries the path it came from,
 * and the dashboard rebuilds that shape as real folders before uploading — so
 * a dropped tree arrives as a tree rather than as a flat pile of files.
 */

export interface NewMenuProps {
  onNewFolder: () => void;
  onFiles: (files: File[], visibility: FileVisibility) => void;
  onFolderUpload: (files: File[]) => void;
  onRejected: (rejected: RejectedFile[]) => void;
  /** What a new file's visibility starts at, from the account's preference. */
  defaultVisibility: FileVisibility;
  className?: string;
}

export function NewMenu({
  onNewFolder,
  onFiles,
  onFolderUpload,
  onRejected,
  defaultVisibility,
  className,
}: NewMenuProps) {
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  function screen(list: FileList | null): File[] {
    const accepted: File[] = [];
    const refused: RejectedFile[] = [];

    for (const file of Array.from(list ?? [])) {
      const problem = screenFile(file);
      if (problem) refused.push(problem);
      else accepted.push(file);
    }

    onRejected(refused);
    return accepted;
  }

  return (
    <>
      <Menu
        className={className}
        trigger={({ ref, ...props }) => (
          <Button ref={ref} className="w-full justify-start gap-3 px-4" {...props}>
            <PlusIcon className="size-5" />
            New
          </Button>
        )}
      >
        <MenuItem icon={<NewFolderIcon className="size-4" />} onClick={onNewFolder}>
          New folder
        </MenuItem>

        <MenuSeparator />

        <MenuItem
          icon={<UploadIcon className="size-4" />}
          onClick={() => filesRef.current?.click()}
        >
          Upload files
        </MenuItem>
        <MenuItem
          icon={<UploadFolderIcon className="size-4" />}
          onClick={() => folderRef.current?.click()}
        >
          Upload folder
        </MenuItem>
      </Menu>

      <input
        ref={filesRef}
        type="file"
        multiple
        accept={ALLOWED_MIME_TYPES.join(',')}
        className="sr-only"
        onChange={(event) => {
          const accepted = screen(event.target.files);
          if (accepted.length > 0) onFiles(accepted, defaultVisibility);
          // Reset, so picking the same file twice in a row still fires.
          event.target.value = '';
        }}
      />

      <input
        ref={folderRef}
        type="file"
        // Not in the JSX types, because it is not in the standard. It is
        // implemented everywhere that matters, and the flow degrades to an
        // ordinary multi-file picker where it is not.
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        multiple
        className="sr-only"
        onChange={(event) => {
          const accepted = screen(event.target.files);
          if (accepted.length > 0) onFolderUpload(accepted);
          event.target.value = '';
        }}
      />
    </>
  );
}
