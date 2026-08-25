import Link from 'next/link';

/**
 * The signed-out shell.
 *
 * A two-column split on desktop: the form on the left, and on the right a plain
 * statement of what the product guarantees. The right panel is the only place
 * the product argues for itself, and it does so with the three facts that are
 * actually true of the implementation rather than with marketing.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(0,32rem)]">
      <main className="flex items-center justify-center px-6 py-16 lg:order-2">{children}</main>

      <aside className="order-first flex flex-col justify-between gap-12 border-b border-line bg-surface px-6 py-10 lg:order-1 lg:border-b-0 lg:border-r lg:px-12 lg:py-14">
        <Link href="/" className="inline-flex items-center gap-2.5 self-start">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-petrol" />
          <span className="text-[15px] font-semibold tracking-tight text-ink">Vault</span>
        </Link>

        <div className="max-w-md">
          <p className="text-xl leading-snug font-medium tracking-tight text-ink lg:text-2xl">
            Every file is private until you say otherwise — and stops being public the moment you
            change your mind.
          </p>

          <dl className="mt-10 flex flex-col gap-6 border-t border-line pt-8">
            <div>
              <dt className="eyebrow">Storage</dt>
              <dd className="mt-1 text-sm text-muted">
                Files go straight to object storage from your browser. Up to 512 MB each.
              </dd>
            </div>
            <div>
              <dt className="eyebrow">Verification</dt>
              <dd className="mt-1 text-sm text-muted">
                Every upload is checked against its own contents before it is accepted.
              </dd>
            </div>
            <div>
              <dt className="eyebrow">Sharing</dt>
              <dd className="mt-1 text-sm text-muted">
                A share link is a one-off key. Revoking it destroys the key for everyone.
              </dd>
            </div>
          </dl>
        </div>

        <p className="text-[13px] text-faint">Built for the Full Stack Engineer assignment.</p>
      </aside>
    </div>
  );
}
