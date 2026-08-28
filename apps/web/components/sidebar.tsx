'use client';

import type { FileVisibility, StorageUsage } from '@sfs/contracts';
import { QuotaMeter } from '@/components/quota-meter';
import { NewMenu, type NewMenuProps } from '@/components/new-menu';
import { FolderIcon, LinkIcon, SettingsIcon, ShieldIcon, TrashBinIcon } from '@/components/icons';
import { cx } from '@/lib/cx';

/**
 * The rail: what you can add, what you can narrow to, and how much room is left.
 *
 * Pinned for the height of the window so the storage meter never scrolls away.
 * A quota you have to go looking for is a quota you find out about by hitting
 * it.
 */

export type FilterValue = FileVisibility | 'ALL';

/** The trash is a place rather than a filter, so it is its own value. */
export type RailView = FilterValue | 'TRASH';

const FILTERS: { value: RailView; label: string; icon: React.ReactNode }[] = [
  { value: 'ALL', label: 'My files', icon: <FolderIcon className="size-4" /> },
  { value: 'PRIVATE', label: 'Private', icon: <ShieldIcon className="size-4" /> },
  { value: 'PUBLIC', label: 'Shared', icon: <LinkIcon className="size-4" /> },
  { value: 'TRASH', label: 'Trash', icon: <TrashBinIcon className="size-4" /> },
];

export function Sidebar({
  filter,
  onFilter,
  onOpenSettings,
  storage,
  newMenu,
}: {
  filter: RailView;
  onFilter: (value: RailView) => void;
  onOpenSettings: () => void;
  storage: StorageUsage | null;
  newMenu: Omit<NewMenuProps, 'className'>;
}) {
  return (
    <aside className="hidden w-60 shrink-0 flex-col gap-5 lg:sticky lg:top-[4.75rem] lg:flex lg:h-[calc(100dvh-6.5rem)]">
      <NewMenu {...newMenu} />

      <nav aria-label="Filter files" className="flex flex-col gap-0.5">
        {FILTERS.map((entry) => (
          <RailLink
            key={entry.value}
            icon={entry.icon}
            label={entry.label}
            active={filter === entry.value}
            onClick={() => onFilter(entry.value)}
          />
        ))}
      </nav>

      <div className="mt-auto flex flex-col gap-4 border-t border-line pt-4">
        {/* Settings sits with the account, not with the filters, but a rail is
            also where people look for it — so it is reachable from both. */}
        <RailLink
          icon={<SettingsIcon className="size-4" />}
          label="Settings"
          active={false}
          onClick={onOpenSettings}
        />
        <QuotaMeter usage={storage} />
      </div>
    </aside>
  );
}

function RailLink({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cx(
        'flex items-center gap-3 rounded-full px-3.5 py-2.5 text-left text-[13px] font-medium transition-colors',
        active ? 'bg-honey-wash text-ink' : 'text-muted hover:bg-sunken hover:text-ink',
      )}
    >
      <span className={active ? 'text-honey-strong' : 'text-faint'}>{icon}</span>
      {label}
    </button>
  );
}
