'use client';

import { useState } from 'react';
import type { UploadManager, UploadTask } from '@/lib/upload-manager';
import { formatBytes } from '@/lib/format';
import { ChevronDownIcon, CheckIcon, CloseIcon, fileGlyphFor } from '@/components/icons';
import { cx } from '@/components/ui/primitives';

/**
 * Uploads in flight, in the corner, the way every file service shows them.
 *
 * A panel rather than rows in the grid, because uploads outlive the folder they
 * were started from: someone drops twenty files and keeps browsing, and the
 * progress has to follow them rather than disappear when the listing changes.
 *
 * Each row carries a real bar. The tiles in the grid fill with honey as a piece
 * of ambient feedback; this is the place you look when you actually want to
 * know how far along something is, so it says a percentage and a size.
 */

const STATUS_LABELS: Record<UploadTask['status'], string> = {
  reserving: 'Preparing',
  transferring: 'Uploading',
  verifying: 'Checking',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function UploadTray({
  tasks,
  manager,
}: {
  tasks: UploadTask[];
  manager: UploadManager;
}) {
  const [collapsed, setCollapsed] = useState(false);

  if (tasks.length === 0) return null;

  const inFlight = tasks.filter(
    (task) => task.status !== 'done' && task.status !== 'failed' && task.status !== 'cancelled',
  );
  const failed = tasks.filter((task) => task.status === 'failed');

  const heading =
    inFlight.length > 0
      ? `Uploading ${inFlight.length} ${inFlight.length === 1 ? 'file' : 'files'}`
      : failed.length > 0
        ? `${failed.length} ${failed.length === 1 ? 'upload' : 'uploads'} failed`
        : 'Uploads complete';

  return (
    <aside
      aria-label="Uploads"
      className="fixed bottom-4 right-4 z-40 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-panel border border-line bg-surface shadow-[0_16px_40px_-16px_rgb(23_22_15/0.32)]"
    >
      <header className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
        <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{heading}</p>

        <button
          type="button"
          aria-label={collapsed ? 'Show uploads' : 'Hide uploads'}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((current) => !current)}
          className="rounded-control p-1 text-faint transition-colors hover:bg-sunken hover:text-ink"
        >
          <ChevronDownIcon className={cx('size-4 transition-transform', collapsed && 'rotate-180')} />
        </button>

        <button
          type="button"
          aria-label="Dismiss finished uploads"
          onClick={() => manager.dismissSettled()}
          className="rounded-control p-1 text-faint transition-colors hover:bg-sunken hover:text-ink"
        >
          <CloseIcon className="size-4" />
        </button>
      </header>

      {collapsed ? null : (
        <ul className="max-h-72 overflow-y-auto">
          {tasks.map((task) => (
            <li key={task.id} className="flex items-center gap-3 border-b border-line px-3.5 py-2.5 last:border-b-0">
              <UploadGlyph task={task} />

              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] text-ink" title={task.filename}>
                  {task.filename}
                </p>

                {task.status === 'failed' ? (
                  <p className="text-[12px] text-alert">{task.error}</p>
                ) : task.status === 'done' ? (
                  <p className="text-[12px] text-faint">{formatBytes(task.size)}</p>
                ) : (
                  <>
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-sunken">
                      <div
                        className="h-full rounded-full bg-honey transition-[width] duration-150"
                        style={{ width: `${Math.max(task.progress, 2)}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[12px] text-faint">
                      {STATUS_LABELS[task.status]} · {task.progress}% of {formatBytes(task.size)}
                    </p>
                  </>
                )}
              </div>

              {task.status === 'reserving' || task.status === 'transferring' ? (
                <button
                  type="button"
                  aria-label={`Cancel ${task.filename}`}
                  onClick={() => manager.cancel(task.id)}
                  className="rounded-control p-1 text-faint transition-colors hover:bg-sunken hover:text-ink"
                >
                  <CloseIcon className="size-4" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

function UploadGlyph({ task }: { task: UploadTask }) {
  const Glyph = fileGlyphFor(task.contentType);

  if (task.status === 'done') {
    return (
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-honey text-honey-ink">
        <CheckIcon className="size-4" />
      </span>
    );
  }

  return (
    <Glyph
      className={cx('size-5 shrink-0', task.status === 'failed' ? 'text-alert' : 'text-faint')}
    />
  );
}
