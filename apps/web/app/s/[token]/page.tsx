import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { shareTokenSchema, type PublicFileResource } from '@sfs/contracts';
import { API_BASE_URL, serverApiBaseUrl } from '@/lib/config';
import { formatBytes, formatContentType, formatDate } from '@/lib/format';

/**
 * What a recipient of a share link sees.
 *
 * Rendered on the server so the file's name and size are in the HTML itself —
 * this page is often opened by someone who has never used the product, on a
 * phone, from a chat app, and it should not depend on a JavaScript bundle
 * loading before it says anything.
 *
 * It is also the only page in the app reachable without an account, so it shows
 * the minimum that makes the download make sense: what the file is called, how
 * big it is, and who shared it. No file id, no email, no account.
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Shared file',
  // A share link is a credential. It must not end up in a search index, and the
  // filename must not leak through a link preview.
  robots: { index: false, follow: false },
};

async function fetchSharedFile(token: string): Promise<PublicFileResource | null> {
  const response = await fetch(`${serverApiBaseUrl()}/api/v1/share/${token}`, {
    // The owner can revoke at any moment, so this is never cached.
    cache: 'no-store',
  });

  if (!response.ok) return null;
  return (await response.json()) as PublicFileResource;
}

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  // A malformed token is not worth a round trip, and the same 404 is the right
  // answer for it as for one that simply does not resolve.
  if (!shareTokenSchema.safeParse(token).success) notFound();

  const file = await fetchSharedFile(token);
  if (!file) notFound();

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line px-4 py-4 sm:px-6">
        <Link href="/" className="inline-flex items-center gap-2.5">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-petrol" />
          <span className="text-[15px] font-semibold tracking-tight text-ink">Vault</span>
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <article className="w-full max-w-lg rounded-panel border border-line bg-surface p-6 sm:p-8">
          <p className="eyebrow text-amber">Shared file</p>

          <h1 className="mt-3 text-xl font-semibold tracking-tight break-words text-ink sm:text-2xl">
            {file.filename}
          </h1>

          {file.ownerDisplayName ? (
            <p className="mt-1.5 text-sm text-muted">Shared by {file.ownerDisplayName}</p>
          ) : null}

          <dl className="mt-7 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-6 sm:grid-cols-3">
            <div>
              <dt className="eyebrow">Size</dt>
              <dd className="measured mt-1 text-sm text-ink">{formatBytes(file.size)}</dd>
            </div>
            <div>
              <dt className="eyebrow">Type</dt>
              <dd className="measured mt-1 text-sm text-ink">
                {formatContentType(file.contentType)}
              </dd>
            </div>
            <div>
              <dt className="eyebrow">Uploaded</dt>
              <dd className="measured mt-1 text-sm text-ink">{formatDate(file.createdAt)}</dd>
            </div>
          </dl>

          {/*
            A plain anchor. The API answers with a redirect to a short-lived
            storage URL, and the browser handles the transfer itself — so a
            500 MB download does not depend on this page staying open, and no
            JavaScript has to run for the link to work at all.
          */}
          <a
            href={`${API_BASE_URL}/api/v1/share/${token}/download`}
            className="mt-8 inline-flex h-10 w-full items-center justify-center rounded-control bg-petrol px-4 text-sm font-medium text-petrol-ink transition-opacity hover:opacity-90 sm:w-auto"
          >
            Download file
          </a>

          <p className="mt-4 text-[13px] text-faint">
            This link works until the person who shared it turns it off.
          </p>
        </article>
      </main>

      <footer className="border-t border-line px-4 py-5 text-center sm:px-6">
        <p className="text-[13px] text-muted">
          Want your own private storage?{' '}
          <Link
            href="/register"
            className="font-medium text-petrol underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
        </p>
      </footer>
    </div>
  );
}
