'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { previewKindOf, type FileResource } from '@sfs/contracts';
import { apiRequest } from '@/lib/api-client';
import { usePreview } from '@/lib/use-preview';
import { useFileContent } from '@/lib/use-file-content';
import { formatBytes, formatContentType, formatDateTime } from '@/lib/format';
import {
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  fileGlyphFor,
  TrashIcon,
} from '@/components/icons';
import { Button, ErrorNote, Spinner, cx } from '@/components/ui/primitives';

/**
 * Opening a file.
 *
 * One overlay for every kind, because what changes between an image and a text
 * file is the middle of the screen and nothing else — the title, the actions,
 * the arrows and the keyboard all behave the same, and writing five viewers
 * would mean five places for them to drift apart.
 *
 * What goes in the middle is decided by `previewKindOf`, from the type the
 * server established by reading the bytes. Text is the one kind that is not a
 * URL: it arrives as a string and is put into an element as text, so a file
 * whose contents are HTML is shown rather than run.
 */

interface FileViewerProps {
  /** The list being browsed, so the arrows have somewhere to go. */
  files: FileResource[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onDelete: (file: FileResource) => void;
  /** Fired after an edit is saved, so the list picks up the new size. */
  onChanged: () => void;
}

export function FileViewer({
  files,
  index,
  onIndexChange,
  onClose,
  onDelete,
  onChanged,
}: FileViewerProps) {
  const file = files[index];

  const goPrevious = useCallback(() => {
    if (index > 0) onIndexChange(index - 1);
  }, [index, onIndexChange]);

  const goNext = useCallback(() => {
    if (index < files.length - 1) onIndexChange(index + 1);
  }, [index, files.length, onIndexChange]);

  /*
    Focus is taken on open, kept inside while open, and given back on close.

    A `<dialog>` gets all three from the browser; this overlay is a div, because
    it fills the screen and holds media that a top-layer element handles badly.
    That means doing the work by hand — otherwise Tab walks the file list behind
    the viewer, and closing leaves focus at the top of the page instead of on
    the file that was just being read.
  */
  const overlay = useRef<HTMLDivElement>(null);
  const returnFocusTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnFocusTo.current = document.activeElement as HTMLElement | null;
    overlay.current?.focus();

    return () => returnFocusTo.current?.focus?.();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Ignored while typing, or the editor could not contain a left arrow.
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;

      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') goPrevious();
      if (event.key === 'ArrowRight') goNext();

      if (event.key === 'Tab') trapFocus(overlay.current, event);
    }

    document.addEventListener('keydown', onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [onClose, goPrevious, goNext]);

  if (!file) return null;

  return (
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label={file.filename}
      // Focusable so the overlay itself can hold focus on open, but not a tab
      // stop of its own once the person starts moving through the controls.
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col bg-ink/92 backdrop-blur-sm"
    >
      <header className="flex shrink-0 items-center gap-3 px-3 py-3 sm:px-5">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-control p-2 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          <CloseIcon className="size-5" />
        </button>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-white" title={file.filename}>
            {file.filename}
          </p>
          <p className="truncate text-[12px] text-white/60">
            {formatContentType(file.contentType)} · {formatBytes(file.size)} ·{' '}
            {formatDateTime(file.createdAt)}
          </p>
        </div>

        <ViewerAction
          label="Download"
          onClick={() => {
            void (async () => {
              // The API answers with a signed URL rather than the bytes, so the
              // browser does the transfer and a large file does not depend on
              // this overlay staying open.
              const payload = await apiRequest<{ url: string }>(
                `/api/v1/files/${file.id}/download-url`,
              );
              window.location.href = payload.url;
            })();
          }}
        >
          <DownloadIcon className="size-5" />
        </ViewerAction>

        <ViewerAction label="Delete" danger onClick={() => onDelete(file)}>
          <TrashIcon className="size-5" />
        </ViewerAction>
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-4 sm:px-4">
        {index > 0 ? (
          <ArrowButton side="left" label="Previous file" onClick={goPrevious} />
        ) : null}

        {/* Keyed by id: switching files must reset zoom, scroll and edit state. */}
        <ViewerBody key={file.id} file={file} onChanged={onChanged} />

        {index < files.length - 1 ? (
          <ArrowButton side="right" label="Next file" onClick={goNext} />
        ) : null}
      </div>

      <footer className="shrink-0 pb-3 text-center text-[12px] text-white/50">
        {index + 1} of {files.length}
      </footer>
    </div>
  );
}

/**
 * Keeps Tab inside the overlay by wrapping at both ends.
 *
 * Reads the focusable elements per keystroke rather than caching them: the
 * viewer's contents change as files are stepped through, and a cached list
 * would send focus to a button that is no longer there.
 */
function trapFocus(container: HTMLElement | null, event: KeyboardEvent): void {
  if (!container) return;

  const focusable = [
    ...container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((element) => element.offsetParent !== null);

  if (focusable.length === 0) return;

  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  const active = document.activeElement;

  if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last.focus();
    return;
  }

  if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function ViewerBody({ file, onChanged }: { file: FileResource; onChanged: () => void }) {
  const kind = previewKindOf(file.contentType);
  const preview = usePreview(file.id, file.contentType);
  const Glyph = fileGlyphFor(file.contentType);

  if (kind === 'text') return <TextBody file={file} onChanged={onChanged} />;

  if (kind === 'none') {
    return (
      <Placeholder>
        <Glyph className="mx-auto size-12 text-white/40" />
        <p className="mt-4 text-sm font-semibold text-white">No preview for this kind of file</p>
        <p className="mt-1 text-[13px] text-white/60">
          Download it to open it in whatever app it belongs to.
        </p>
      </Placeholder>
    );
  }

  if (preview.status === 'loading') {
    return (
      <Placeholder>
        <Spinner className="mx-auto size-6 text-white/70" />
      </Placeholder>
    );
  }

  if (preview.status !== 'ready') {
    return (
      <Placeholder>
        <p className="text-sm text-white">This file could not be opened.</p>
      </Placeholder>
    );
  }

  if (kind === 'image') return <ImageBody url={preview.url} alt={file.filename} />;

  if (kind === 'video') {
    return (
      <video
        src={preview.url}
        controls
        autoPlay
        className="max-h-full max-w-full rounded-panel bg-black"
      />
    );
  }

  if (kind === 'audio') {
    return (
      <Placeholder>
        <Glyph className="mx-auto size-12 text-white/40" />
        <p className="mt-4 truncate text-sm font-semibold text-white">{file.filename}</p>
        <audio src={preview.url} controls autoPlay className="mt-4 w-full" />
      </Placeholder>
    );
  }

  /*
    A PDF, rendered by the browser's own viewer inside an iframe pointed at the
    storage origin — never at this app's. A PDF that does execute script finds
    no session, no cookie and no DOM of ours there. `sandbox` keeps it from
    navigating the page it sits in.
  */
  return (
    <iframe
      src={preview.url}
      title={file.filename}
      sandbox="allow-scripts allow-same-origin allow-downloads"
      className="size-full rounded-panel border-0 bg-white"
    />
  );
}

/**
 * An image, zoomable and draggable.
 *
 * Zoom is on the wheel, on two buttons and on a double-click, because people
 * reach for all three. Panning only does anything while zoomed in — dragging an
 * image that already fits would move it off centre for no reason.
 */
function ImageBody({ url, alt }: { url: string; alt: string }) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragging = useRef<{ x: number; y: number } | null>(null);

  const zoomBy = useCallback((factor: number) => {
    setScale((current) => {
      const next = Math.min(8, Math.max(1, current * factor));
      // Returning to fit re-centres, so a reset is always a clean reset.
      if (next === 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  }, []);

  return (
    <div
      className="relative flex size-full items-center justify-center overflow-hidden"
      onWheel={(event) => {
        event.preventDefault();
        zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15);
      }}
      onDoubleClick={() => (scale > 1 ? setScale(1) : zoomBy(2))}
      onPointerDown={(event) => {
        if (scale === 1) return;
        dragging.current = { x: event.clientX - offset.x, y: event.clientY - offset.y };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!dragging.current) return;
        setOffset({ x: event.clientX - dragging.current.x, y: event.clientY - dragging.current.y });
      }}
      onPointerUp={() => {
        dragging.current = null;
      }}
      style={{ cursor: scale > 1 ? 'grab' : 'default' }}
    >
      {/* A short-lived signed URL on the storage origin, which next/image can
          neither optimise nor cache — and must not, since it expires. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={alt}
        draggable={false}
        style={{
          transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          transition: dragging.current ? 'none' : 'transform 120ms ease-out',
        }}
        className="max-h-full max-w-full select-none object-contain"
      />

      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-ink/80 px-1.5 py-1 backdrop-blur">
        <ZoomButton label="Zoom out" onClick={() => zoomBy(1 / 1.4)}>
          <span aria-hidden="true" className="text-lg leading-none">
            −
          </span>
        </ZoomButton>
        <button
          type="button"
          onClick={() => {
            setScale(1);
            setOffset({ x: 0, y: 0 });
          }}
          className="min-w-14 rounded-full px-2 py-1 text-[12px] font-semibold text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        >
          {Math.round(scale * 100)}%
        </button>
        <ZoomButton label="Zoom in" onClick={() => zoomBy(1.4)}>
          <span aria-hidden="true" className="text-lg leading-none">
            +
          </span>
        </ZoomButton>
      </div>
    </div>
  );
}

/**
 * A text file, shown and — when it is a kind that can be — edited.
 *
 * The contents go into a <pre> or a <textarea> as text. Nothing here is ever
 * inserted as markup, which is what makes opening a file that might contain
 * HTML a display decision rather than a security one.
 */
function TextBody({ file, onChanged }: { file: FileResource; onChanged: () => void }) {
  const content = useFileContent(file.id, true);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editing = draft !== null;

  if (content.status === 'loading') {
    return (
      <Placeholder>
        <Spinner className="mx-auto size-6 text-white/70" />
      </Placeholder>
    );
  }

  if (content.status === 'failed') {
    return (
      <Placeholder>
        <p className="text-sm text-white">{content.error}</p>
      </Placeholder>
    );
  }

  async function save() {
    if (draft === null) return;
    setSaving(true);
    setError(null);
    try {
      await content.save(draft);
      setDraft(null);
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save this file.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex size-full max-w-4xl flex-col overflow-hidden rounded-panel bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <p className="text-[12px] text-muted">
          {content.truncated
            ? 'Showing the first part of this file. Download it to read the rest.'
            : formatContentType(file.contentType)}
        </p>

        <div className="flex gap-2">
          {editing ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button size="sm" loading={saving} onClick={() => void save()}>
                Save
              </Button>
            </>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              // A truncated file cannot be edited: saving would write back only
              // the part that was loaded and silently destroy the rest.
              disabled={content.truncated}
              onClick={() => setDraft(content.content)}
            >
              Edit
            </Button>
          )}
        </div>
      </div>

      {error ? (
        <div className="px-4 pt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : null}

      {editing ? (
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          className="min-h-0 flex-1 resize-none bg-surface p-4 font-mono text-[13px] leading-relaxed text-ink outline-none"
        />
      ) : (
        <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[13px] leading-relaxed text-ink">
          {content.content}
        </pre>
      )}
    </div>
  );
}

function Placeholder({ children }: { children: React.ReactNode }) {
  return (
    <div className="w-full max-w-sm rounded-panel bg-white/5 px-6 py-10 text-center">{children}</div>
  );
}

function ArrowButton({
  side,
  label,
  onClick,
}: {
  side: 'left' | 'right';
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cx(
        'absolute top-1/2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full',
        'bg-ink/70 text-white/80 backdrop-blur transition-colors hover:bg-ink hover:text-white',
        side === 'left' ? 'left-2 sm:left-4' : 'right-2 sm:right-4',
      )}
    >
      <ChevronRightIcon className={cx('size-5', side === 'left' && 'rotate-180')} />
    </button>
  );
}

function ViewerAction({
  label,
  danger = false,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx(
        'rounded-control p-2 transition-colors',
        danger
          ? 'text-white/70 hover:bg-alert hover:text-white'
          : 'text-white/70 hover:bg-white/10 hover:text-white',
      )}
    >
      {children}
    </button>
  );
}

function ZoomButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white"
    >
      {children}
    </button>
  );
}
