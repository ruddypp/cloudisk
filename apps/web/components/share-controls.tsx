'use client';

import { useEffect, useState } from 'react';
import type { FileResource } from '@sfs/contracts';
import { Button, cx } from '@/components/ui/primitives';

/**
 * The share link for a public file.
 *
 * The token is shown in full rather than hidden behind a "Copy" button alone.
 * It is the credential that grants access, and a person deciding whether to
 * revoke it should be able to see the thing they are revoking.
 */

interface ShareControlsProps {
  file: FileResource;
  onRevoke: () => void;
  onRotate: () => void;
  busy: boolean;
}

export function ShareControls({ file, onRevoke, onRotate, busy }: ShareControlsProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  // A file can be public a moment before the server-issued token arrives, while
  // an optimistic update is still settling.
  if (!file.share) {
    return <p className="text-[13px] text-muted">Creating the link…</p>;
  }

  const { url } = file.share;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Clipboard access is denied in some browsers and on insecure origins.
      // Selecting the text is then the fallback, and it is already visible.
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-control bg-amber-soft/50 p-3">
      <div className="flex items-center gap-2">
        <span className="eyebrow shrink-0 text-amber">Share link</span>
        <code className="measured min-w-0 flex-1 truncate text-[13px] text-ink" title={url}>
          {url}
        </code>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
        <Button variant="ghost" size="sm" onClick={onRotate} disabled={busy}>
          Replace link
        </Button>
        <Button variant="ghost" size="sm" onClick={onRevoke} disabled={busy}>
          Stop sharing
        </Button>
      </div>

      <p className={cx('text-[13px] text-muted')}>
        Anyone with this link can download the file. Replacing or stopping breaks it for everyone.
      </p>
    </div>
  );
}
