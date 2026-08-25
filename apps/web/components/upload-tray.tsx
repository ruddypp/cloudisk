'use client';

import { UPLOAD_PHASES, type UploadTask } from '@/lib/upload-manager';
import { formatBytes } from '@/lib/format';
import { Button, cx } from '@/components/ui/primitives';

/**
 * Uploads in flight.
 *
 * The three phases shown here are the three real steps of the protocol —
 * reserve a slot, transfer the bytes, verify what landed — not a decorative
 * stepper. Showing them separately means a file that sits at "Verifying" is
 * legibly different from one that stalled at 40% of its transfer, which matters
 * because only one of those is worth cancelling.
 */

const PHASE_LABELS: Record<(typeof UPLOAD_PHASES)[number], string> = {
  reserving: 'Reserve',
  transferring: 'Transfer',
  verifying: 'Verify',
};

interface UploadTrayProps {
  tasks: UploadTask[];
  onCancel: (id: string) => void;
  onDismiss: (id: string) => void;
  onDismissSettled: () => void;
}

export function UploadTray({ tasks, onCancel, onDismiss, onDismissSettled }: UploadTrayProps) {
  if (tasks.length === 0) return null;

  const settled = tasks.filter((task) => isSettled(task)).length;

  return (
    <section aria-label="Uploads" className="rounded-panel border border-line bg-surface">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h2 className="eyebrow">
          Uploading — {tasks.length - settled} of {tasks.length} in progress
        </h2>
        {settled > 0 ? (
          <Button variant="ghost" size="sm" onClick={onDismissSettled}>
            Clear finished
          </Button>
        ) : null}
      </header>

      <ul>
        {tasks.map((task) => (
          <UploadRow key={task.id} task={task} onCancel={onCancel} onDismiss={onDismiss} />
        ))}
      </ul>
    </section>
  );
}

function UploadRow({
  task,
  onCancel,
  onDismiss,
}: {
  task: UploadTask;
  onCancel: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  const active = !isSettled(task);

  return (
    <li
      // The tint fills the row itself: progress is a property of this record,
      // not a separate widget parked next to it.
      style={
        task.status === 'transferring'
          ? ({ '--transfer-progress': `${task.progress}%` } as React.CSSProperties)
          : undefined
      }
      className={cx(
        'record-in border-b border-line px-4 py-3 last:border-b-0',
        task.status === 'transferring' && 'transfer-tint',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink" title={task.filename}>
            {task.filename}
          </p>
          <p className="measured mt-0.5 text-[13px] text-faint">{formatBytes(task.size)}</p>
        </div>

        {active ? (
          <div className="flex items-center gap-3">
            <PhaseTrack task={task} />
            <Button variant="ghost" size="sm" onClick={() => onCancel(task.id)}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <span
              className={cx(
                'eyebrow',
                task.status === 'done' ? 'text-petrol' : task.status === 'failed' ? 'text-wax' : '',
              )}
            >
              {task.status === 'done'
                ? 'Stored'
                : task.status === 'failed'
                  ? 'Failed'
                  : 'Cancelled'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => onDismiss(task.id)}>
              Dismiss
            </Button>
          </div>
        )}
      </div>

      {task.error && task.status === 'failed' ? (
        <p className="mt-2 text-[13px] text-wax">{task.error}</p>
      ) : null}
    </li>
  );
}

/** The three protocol steps, with the current one lit. */
function PhaseTrack({ task }: { task: UploadTask }) {
  const currentIndex = UPLOAD_PHASES.indexOf(task.status as (typeof UPLOAD_PHASES)[number]);

  return (
    <div className="flex items-center gap-2" aria-live="polite">
      <span className="sr-only">
        {PHASE_LABELS[UPLOAD_PHASES[currentIndex] ?? 'reserving']}
        {task.status === 'transferring' ? `, ${task.progress}% sent` : ''}
      </span>

      <div aria-hidden="true" className="hidden items-center gap-1.5 sm:flex">
        {UPLOAD_PHASES.map((phase, index) => (
          <span
            key={phase}
            className={cx(
              'eyebrow transition-colors',
              index < currentIndex && 'text-faint line-through',
              index === currentIndex && 'text-petrol',
              index > currentIndex && 'text-faint opacity-50',
            )}
          >
            {PHASE_LABELS[phase]}
          </span>
        ))}
      </div>

      <span aria-hidden="true" className="measured w-11 text-right text-[13px] text-petrol">
        {task.status === 'transferring' ? `${task.progress}%` : '···'}
      </span>
    </div>
  );
}

function isSettled(task: UploadTask): boolean {
  return task.status === 'done' || task.status === 'failed' || task.status === 'cancelled';
}
