'use client';

import { useEffect, useState } from 'react';
import {
  SHARE_ROLES,
  SHARE_ROLE_DESCRIPTIONS,
  SHARE_ROLE_LABELS,
  type ShareLink,
  type ShareRole,
} from '@sfs/contracts';
import { LinkIcon } from '@/components/icons';
import { Button, cx } from '@/components/ui/primitives';

/**
 * One link, and what it lets people do.
 *
 * The same panel serves a file and a folder, because from the owner's side they
 * are the same decision: is there a link, and how much does it give away.
 *
 * The role sits next to the URL rather than behind a menu, because it is the
 * part people get wrong. "Anyone with the link" is understood; *what* they can
 * do with it is the sentence that has to be on screen at the moment the link is
 * copied.
 */
export function SharePanel({
  share,
  label,
  busy,
  onCreate,
  onSetRole,
  onRevoke,
}: {
  share: ShareLink | null;
  /** What is being shared, for the sentence describing the state. */
  label: 'file' | 'folder';
  busy: boolean;
  onCreate: (role: ShareRole) => void;
  onSetRole: (role: ShareRole) => void;
  onRevoke: () => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  if (!share) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-muted">
          {label === 'folder'
            ? 'Only you can open this folder.'
            : 'Only you can open this file.'}
        </p>

        <div className="flex flex-wrap gap-2">
          {SHARE_ROLES.map((role) => (
            <Button
              key={role}
              variant={role === 'VIEW' ? 'primary' : 'secondary'}
              size="sm"
              disabled={busy}
              onClick={() => onCreate(role)}
            >
              {role === 'VIEW' ? 'Get a view link' : 'Get an edit link'}
            </Button>
          ))}
        </div>

        <p className="text-[12px] text-faint">
          {label === 'folder'
            ? 'A link reaches everything inside this folder, and nothing else.'
            : 'A link reaches this file, and nothing else.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 rounded-control bg-honey-wash px-3 py-2">
        <LinkIcon className="size-4 shrink-0 text-honey-strong" />
        <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink" title={share.url}>
          {share.url}
        </code>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="field-label">Anyone with the link</span>
        <div role="radiogroup" aria-label="What the link allows" className="flex gap-2">
          {SHARE_ROLES.map((role) => (
            <button
              key={role}
              type="button"
              role="radio"
              aria-checked={share.role === role}
              disabled={busy}
              onClick={() => onSetRole(role)}
              className={cx(
                'flex-1 rounded-control border px-3 py-2 text-left transition-colors disabled:opacity-60',
                share.role === role
                  ? 'border-honey-line bg-honey-wash'
                  : 'border-line hover:bg-sunken',
              )}
            >
              <span className="block text-[13px] font-semibold text-ink">
                {SHARE_ROLE_LABELS[role]}
              </span>
              <span className="block text-[12px] text-muted">
                {role === 'EDIT' && label === 'file'
                  ? 'Can rename and delete'
                  : SHARE_ROLE_DESCRIPTIONS[role]}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            void navigator.clipboard
              .writeText(share.url)
              .then(() => setCopied(true))
              // Clipboard access is refused on insecure origins and in some
              // browsers. The link is on screen either way.
              .catch(() => setCopied(false));
          }}
        >
          {copied ? 'Copied' : 'Copy link'}
        </Button>
        <Button variant="danger" size="sm" disabled={busy} onClick={onRevoke}>
          Turn off link
        </Button>
      </div>

      {share.role === 'EDIT' ? (
        <p className="text-[12px] text-alert">
          {label === 'folder'
            ? 'Anyone with this link can upload, rename and delete inside it, without an account. What they add counts against your storage.'
            : 'Anyone with this link can rename or delete this file, without an account.'}
        </p>
      ) : null}
    </div>
  );
}
