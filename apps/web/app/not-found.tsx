import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="field-label">404</p>
      <h1 className="text-xl font-semibold tracking-tight text-ink">This page does not exist</h1>
      <p className="max-w-sm text-sm text-muted">
        The link may be mistyped, or it may have pointed to something that has since been removed.
      </p>
      <Link
        href="/dashboard"
        className="mt-2 text-sm font-medium text-ink underline-offset-4 hover:underline"
      >
        Go to your files
      </Link>
    </main>
  );
}
