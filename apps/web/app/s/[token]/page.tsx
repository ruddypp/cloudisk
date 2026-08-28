import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { previewKindOf, shareTokenSchema, type SharedView } from '@sfs/contracts';
import { API_BASE_URL, serverApiBaseUrl } from '@/lib/config';
import { formatBytes, formatContentType, formatDate } from '@/lib/format';
import { DownloadIcon, fileGlyphFor } from '@/components/icons';
import { Wordmark } from '@/components/wordmark';
import { ReportFile } from '@/components/report-file';
import { SharedFolder } from '@/components/shared-folder';

/**
 * What a recipient of a share link sees.
 *
 * Rendered on the server, so the file's name, size and picture are in the HTML
 * itself. This page is usually opened by someone who has never used the
 * product, on a phone, from a chat app — it should not wait on a JavaScript
 * bundle before it says anything.
 *
 * It shows the minimum that makes the download make sense: what the file is
 * called, how big it is, what it looks like, and who sent it. No email, no
 * account, nothing about the owner beyond the name they chose to display.
 *
 * A link can also point at a folder, and then this page hands over to a client
 * component that browses it — and, when the link says so, uploads into it. The
 * server still renders the first answer, so a viewer sees the contents without
 * waiting for a bundle.
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  // Deliberately generic: it covers a file and a folder alike, and the tab
  // title is one more place the shared item's name does not need to appear.
  title: 'Shared with you',
  // A share link is a credential. It must not be indexed, and the filename must
  // not leak through a link preview.
  robots: { index: false, follow: false },
};

async function fetchSharedView(token: string): Promise<SharedView | null> {
  const response = await fetch(`${serverApiBaseUrl()}/api/v1/shares/${token}`, {
    // The owner can revoke at any moment, so this is never cached.
    cache: 'no-store',
  });

  if (!response.ok) return null;
  return (await response.json()) as SharedView;
}

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  // A malformed token is not worth a round trip, and 404 is the right answer
  // for it just as it is for one that does not resolve.
  if (!shareTokenSchema.safeParse(token).success) notFound();

  const view = await fetchSharedView(token);
  if (!view) notFound();

  if (view.target === 'FOLDER') {
    return (
      <div className="flex min-h-dvh flex-col">
        <header className="border-b border-line px-4 py-4 sm:px-6">
          <Link href="/" className="inline-block">
            <Wordmark />
          </Link>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6">
          <SharedFolder token={token} initial={view} />
        </main>

        <footer className="border-t border-line px-4 py-5 text-center sm:px-6">
          <p className="text-[13px] text-muted">
            Want somewhere private to keep your own files?{' '}
            <Link
              href="/register"
              className="font-semibold text-ink underline decoration-honey decoration-2 underline-offset-4"
            >
              Create an account
            </Link>
          </p>
        </footer>
      </div>
    );
  }

  /* c8 ignore next -- a FILE view always carries its file */
  const file = view.file!;
  const Glyph = fileGlyphFor(file.contentType);
  const kind = previewKindOf(file.contentType);
  const previewUrl = `${API_BASE_URL}/api/v1/shares/${token}/preview`;
  const hasPreview = kind === 'image' || kind === 'video' || kind === 'audio';

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-4 py-5 sm:px-6">
        <Link href="/" className="inline-block">
          <Wordmark />
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-12 sm:px-6">
        <article className="w-full max-w-md overflow-hidden rounded-panel border border-line bg-surface">
          <div
            className={`flex aspect-[4/3] w-full items-center justify-center overflow-hidden border-b border-line ${
              hasPreview ? 'bg-sunken' : 'bg-surface'
            }`}
          >
            {/*
              Each media kind gets the element that plays it. All three point at
              the API, which redirects to a short-lived storage URL, and each
              decodes to media and nothing else — which is what makes serving
              these inline safe when every other file here is download-only.

              A video used to be forced into the <img> below, on the assumption
              that "previewable" meant "an image". It rendered as a broken
              picture in the one place the recipient had no other way to watch
              it.
            */}
            {kind === 'video' ? (
              <video
                src={previewUrl}
                controls
                playsInline
                preload="metadata"
                className="size-full bg-ink object-contain"
              />
            ) : kind === 'audio' ? (
              <div className="flex w-full flex-col items-center gap-4 px-5">
                <Glyph className="size-12 text-faint" />
                <audio src={previewUrl} controls preload="metadata" className="w-full" />
              </div>
            ) : kind === 'image' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt={file.filename} className="size-full object-contain" />
            ) : (
              <Glyph className="size-14 text-faint" />
            )}
          </div>

          <div className="p-5 sm:p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-honey-strong">
              Shared with you
            </p>

            <h1 className="mt-2 break-words text-xl font-bold tracking-tight text-ink">
              {file.filename}
            </h1>

            <p className="mt-1.5 text-[13px] text-muted">
              {formatContentType(file.contentType)} · {formatBytes(file.size)} ·{' '}
              {formatDate(file.createdAt)}
              {view.ownerDisplayName ? ` · from ${view.ownerDisplayName}` : ''}
            </p>

            {/*
              A plain anchor. The API answers with a redirect to a short-lived
              storage URL and the browser handles the transfer itself, so a
              500 MB download does not depend on this page staying open.
            */}
            <a
              href={`${API_BASE_URL}/api/v1/shares/${token}/download`}
              className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-control bg-honey px-5 text-sm font-semibold text-honey-ink transition-[filter] hover:brightness-[0.96]"
            >
              <DownloadIcon className="size-4" />
              Download
            </a>

            <p className="mt-3 text-[12px] text-faint">
              This link works until the person who shared it turns it off.
            </p>

            <div className="mt-5 border-t border-line pt-4">
              <ReportFile token={token} />
            </div>
          </div>
        </article>
      </main>

      <footer className="border-t border-line px-4 py-5 text-center sm:px-6">
        <p className="text-[13px] text-muted">
          Want somewhere private to keep your own files?{' '}
          <Link
            href="/register"
            className="font-semibold text-ink underline decoration-honey decoration-2 underline-offset-4"
          >
            Create an account
          </Link>
        </p>
      </footer>
    </div>
  );
}
