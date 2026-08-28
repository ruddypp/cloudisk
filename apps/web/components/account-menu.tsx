'use client';

import { useAuth } from '@/lib/auth-context';
import { Avatar } from '@/components/avatar';
import { Menu, MenuHeader, MenuItem, MenuSeparator } from '@/components/ui/menu';
import { ChevronDownIcon, SettingsIcon, SignOutIcon, UserIcon } from '@/components/icons';
import { cx } from '@/lib/cx';

/**
 * The account, top right, where every product of this shape keeps it.
 *
 * The panel opens with who you are — a picture, a name, an address — because
 * the first question this menu answers is "am I signed in as the right
 * person", and it should be answerable without clicking anything else.
 */
export function AccountMenu({
  onOpenProfile,
  onOpenSettings,
}: {
  onOpenProfile: () => void;
  onOpenSettings: () => void;
}) {
  const { user, signOut } = useAuth();

  return (
    <Menu
      align="end"
      trigger={({ ref, open, ...props }) => (
        <button
          ref={ref}
          type="button"
          aria-label="Your account"
          className={cx(
            'flex items-center gap-1 rounded-full p-0.5 pr-1.5 transition-colors',
            open ? 'bg-sunken' : 'hover:bg-sunken',
          )}
          {...props}
        >
          <Avatar user={user} size="sm" />
          <ChevronDownIcon
            className={cx('size-4 text-faint transition-transform', open && 'rotate-180')}
          />
        </button>
      )}
    >
      <MenuHeader>
        <p className="truncate text-[13px] font-semibold text-ink">
          {user?.displayName ?? 'Your account'}
        </p>
        <p className="truncate text-[12px] text-muted">{user?.email}</p>
      </MenuHeader>

      <MenuItem icon={<UserIcon className="size-4" />} onClick={onOpenProfile}>
        Profile
      </MenuItem>
      <MenuItem icon={<SettingsIcon className="size-4" />} onClick={onOpenSettings}>
        Settings
      </MenuItem>

      <MenuSeparator />

      <MenuItem icon={<SignOutIcon className="size-4" />} danger onClick={() => void signOut()}>
        Sign out
      </MenuItem>
    </Menu>
  );
}
