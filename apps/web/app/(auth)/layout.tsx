import { AuthAside } from '@/components/auth-aside';

/**
 * The signed-out shell.
 *
 * Two columns on a wide screen, and the second one is not a marketing panel:
 * everyone who reaches this page already intends to sign in, so a column of
 * claims would only be something to look past. It holds the product's own mark
 * at a size you cannot show anywhere else, cropped by the edge the way a stamp
 * is cropped by the paper.
 *
 * Below `lg` it disappears entirely rather than stacking. A decorative panel
 * pushed above a sign-in form on a phone is a scroll between someone and the
 * thing they came to do.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(0,34rem)]">
      <div className="flex flex-col justify-center px-5 py-12 sm:px-10">
        <main className="mx-auto w-full max-w-sm">{children}</main>
      </div>

      <AuthAside />
    </div>
  );
}
