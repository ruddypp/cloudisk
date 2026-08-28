'use client';

import type { PublicUser } from '@sfs/contracts';
import { cx } from '@/lib/cx';

/**
 * A person, drawn as small as the space allows.
 *
 * Falls back to initials rather than to a generic silhouette: in a product with
 * one account per screen the picture is identity, and a grey outline says
 * nothing at all. The initials come from the display name, or from the address
 * when there is no name yet.
 */

const SIZES = {
  sm: 'size-8 text-[12px]',
  md: 'size-10 text-[13px]',
  lg: 'size-20 text-2xl',
} as const;

export function Avatar({
  user,
  size = 'sm',
  className,
}: {
  user: Pick<PublicUser, 'displayName' | 'email' | 'avatarUrl'> | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const label = user?.displayName ?? user?.email ?? '';

  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full',
        'bg-honey-wash font-semibold text-honey-strong select-none',
        SIZES[size],
        className,
      )}
    >
      {user?.avatarUrl ? (
        // Decorative: the name it stands for is always written next to it or
        // carried by the control's own label.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={user.avatarUrl} alt="" className="size-full object-cover" />
      ) : (
        initialsOf(label)
      )}
    </span>
  );
}

function initialsOf(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return '?';

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0]!}${words[1]![0]!}`.toUpperCase();
  }
  // An email address: the first two letters of the local part read better than
  // one letter alone at this size.
  return trimmed.slice(0, 2).toUpperCase();
}
