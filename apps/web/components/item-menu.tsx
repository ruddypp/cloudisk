'use client';

import type { FileResource, FolderResource } from '@sfs/contracts';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu';
import {
  DownloadIcon,
  EyeIcon,
  LinkIcon,
  MoreIcon,
  PencilIcon,
  TrashIcon,
} from '@/components/icons';
import { cx } from '@/lib/cx';

/**
 * The three dots on a row.
 *
 * Every action a file or folder has, in one place, which is what stops a row
 * growing a new icon every time the product does. The two shapes are separate
 * components rather than one with a discriminated prop, because the lists have
 * almost nothing in common beyond the trigger.
 */

function Trigger({ label }: { label: string }) {
  return function render({
    ref,
    open,
    onClick,
    ...props
  }: {
    open: boolean;
    ref: React.RefObject<HTMLButtonElement | null>;
    onClick: () => void;
  }) {
    return (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        {...props}
        // Stops the row's own click: opening the menu is not selecting the file,
        // and a double-click on the dots must not open the viewer.
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        className={cx(
          'rounded-full p-1.5 transition-colors',
          open ? 'bg-sunken text-ink' : 'text-faint hover:bg-sunken hover:text-ink',
        )}
      >
        <MoreIcon className="size-4" />
      </button>
    );
  };
}

/**
 * The actions a file has, as menu items.
 *
 * Shared by the three dots and by the right-click menu, so the two can never
 * come to offer different verbs. When several things are selected, the ones
 * that only make sense for a single item drop out rather than silently acting
 * on whichever was clicked.
 */
export function FileActions({
  file,
  count = 1,
  onOpen,
  onDownload,
  onShare,
  onRename,
  onDelete,
}: {
  file: FileResource;
  count?: number;
  onOpen: (file: FileResource) => void;
  onDownload: (file: FileResource) => void;
  onShare: (file: FileResource) => void;
  onRename: (file: FileResource) => void;
  onDelete: (file: FileResource) => void;
}) {
  const single = count <= 1;

  return (
    <>
      {single ? (
        <MenuItem icon={<EyeIcon className="size-4" />} onClick={() => onOpen(file)}>
          Open
        </MenuItem>
      ) : null}
      <MenuItem icon={<DownloadIcon className="size-4" />} onClick={() => onDownload(file)}>
        Download
      </MenuItem>

      {single ? (
        <>
          <MenuSeparator />
          <MenuItem icon={<LinkIcon className="size-4" />} onClick={() => onShare(file)}>
            {file.share ? 'Manage link' : 'Share'}
          </MenuItem>
          <MenuItem icon={<PencilIcon className="size-4" />} onClick={() => onRename(file)}>
            Rename
          </MenuItem>
        </>
      ) : null}

      <MenuSeparator />

      <MenuItem icon={<TrashIcon className="size-4" />} danger onClick={() => onDelete(file)}>
        {single ? 'Move to trash' : `Move ${count} items to trash`}
      </MenuItem>
    </>
  );
}

export function FolderActions({
  folder,
  count = 1,
  onOpen,
  onShare,
  onRename,
  onDelete,
}: {
  folder: FolderResource;
  count?: number;
  onOpen: (folder: FolderResource) => void;
  onShare: (folder: FolderResource) => void;
  onRename: (folder: FolderResource) => void;
  onDelete: (folder: FolderResource) => void;
}) {
  const single = count <= 1;

  return (
    <>
      {single ? (
        <>
          <MenuItem icon={<EyeIcon className="size-4" />} onClick={() => onOpen(folder)}>
            Open
          </MenuItem>

          <MenuSeparator />

          <MenuItem icon={<LinkIcon className="size-4" />} onClick={() => onShare(folder)}>
            {folder.share ? 'Manage link' : 'Share'}
          </MenuItem>
          <MenuItem icon={<PencilIcon className="size-4" />} onClick={() => onRename(folder)}>
            Rename
          </MenuItem>

          <MenuSeparator />
        </>
      ) : null}

      <MenuItem icon={<TrashIcon className="size-4" />} danger onClick={() => onDelete(folder)}>
        {single ? 'Delete' : `Move ${count} items to trash`}
      </MenuItem>
    </>
  );
}

export function FileMenu({
  file,
  onOpen,
  onDownload,
  onShare,
  onRename,
  onDelete,
}: {
  file: FileResource;
  onOpen: () => void;
  onDownload: () => void;
  onShare: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <Menu align="end" trigger={Trigger({ label: `Actions for ${file.filename}` })}>
      <FileActions
        file={file}
        onOpen={onOpen}
        onDownload={onDownload}
        onShare={onShare}
        onRename={onRename}
        onDelete={onDelete}
      />
    </Menu>
  );
}

export function FolderMenu({
  folder,
  onOpen,
  onShare,
  onRename,
  onDelete,
}: {
  folder: FolderResource;
  onOpen: () => void;
  onShare: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <Menu align="end" trigger={Trigger({ label: `Actions for ${folder.name}` })}>
      <FolderActions
        folder={folder}
        onOpen={onOpen}
        onShare={onShare}
        onRename={onRename}
        onDelete={onDelete}
      />
    </Menu>
  );
}
