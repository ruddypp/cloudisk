'use client';

import type { StorageUsage } from '@sfs/contracts';
import { formatBytes } from '@/lib/format';
import { cx } from '@/components/ui/primitives';

/**
 * How much room is left.
 *
 * One line of plain text and a thin track. It is reference information, not a
 * headline, so it is sized and coloured to be found when looked for and ignored
 * otherwise — until it is nearly full, which is the one moment it should speak
 * up.
 */
export function QuotaMeter({ usage }: { usage: StorageUsage | null }) {
  if (!usage) {
    return <div className="h-10 animate-pulse rounded-control bg-sunken" aria-hidden="true" />;
  }

  const ratio = usage.quotaBytes > 0 ? Math.min(1, usage.usedBytes / usage.quotaBytes) : 0;
  const nearlyFull = ratio >= 0.9;

  return (
    <div>
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={usage.quotaBytes}
        aria-valuenow={usage.usedBytes}
        aria-valuetext={`${formatBytes(usage.usedBytes)} of ${formatBytes(usage.quotaBytes)} used`}
        className="h-1.5 w-full overflow-hidden rounded-full bg-sunken"
      >
        <div
          className={cx(
            'h-full rounded-full transition-[width] duration-300',
            nearlyFull ? 'bg-alert' : 'bg-honey',
          )}
          style={{ width: `${Math.max(ratio * 100, usage.usedBytes > 0 ? 2 : 0)}%` }}
        />
      </div>

      <p className="mt-2 text-[12px] text-muted">
        {formatBytes(usage.usedBytes)} of {formatBytes(usage.quotaBytes)} used
      </p>

      {nearlyFull ? (
        <p className="mt-1 text-[12px] font-medium text-alert">
          Almost full. Delete a file to make room.
        </p>
      ) : null}
    </div>
  );
}
