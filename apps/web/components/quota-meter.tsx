'use client';

import type { StorageUsage } from '@sfs/contracts';
import { formatBytes } from '@/lib/format';
import { cx } from '@/components/ui/primitives';

/**
 * Storage used, drawn as discrete segments rather than a continuous bar.
 *
 * A quota is a countable thing — there is a fixed amount and you have spent
 * some of it — and segments show that directly. A smooth bar reads as progress
 * toward a goal, which is the opposite of what a limit means.
 */

const SEGMENTS = 32;

export function QuotaMeter({ usage }: { usage: StorageUsage | null }) {
  if (!usage) {
    return <div className="h-16 animate-pulse rounded-control bg-sunken" aria-hidden="true" />;
  }

  const ratio = usage.quotaBytes > 0 ? usage.usedBytes / usage.quotaBytes : 0;
  const filled = Math.min(SEGMENTS, Math.ceil(ratio * SEGMENTS));
  const nearlyFull = ratio >= 0.9;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="eyebrow">Storage</span>
        <span className="measured text-[13px] text-muted">
          {usage.fileCount} {usage.fileCount === 1 ? 'file' : 'files'}
        </span>
      </div>

      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={usage.quotaBytes}
        aria-valuenow={usage.usedBytes}
        aria-valuetext={`${formatBytes(usage.usedBytes)} of ${formatBytes(usage.quotaBytes)} used`}
        className="mt-3 flex gap-[3px]"
      >
        {Array.from({ length: SEGMENTS }, (_, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={cx(
              'h-6 flex-1 rounded-[2px] transition-colors',
              index < filled ? (nearlyFull ? 'bg-amber' : 'bg-petrol') : 'bg-sunken',
            )}
          />
        ))}
      </div>

      <p className="measured mt-2.5 text-[13px] text-muted">
        {formatBytes(usage.usedBytes)}{' '}
        <span className="text-faint">of {formatBytes(usage.quotaBytes)}</span>
      </p>

      {nearlyFull ? (
        <p className="mt-2 text-[13px] text-amber">
          Almost out of space. Delete a file to make room.
        </p>
      ) : null}
    </div>
  );
}
