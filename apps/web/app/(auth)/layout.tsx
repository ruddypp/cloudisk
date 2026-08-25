/**
 * The signed-out shell.
 *
 * A single centred column rather than the usual split with a marketing panel.
 * Everyone who reaches this page already intends to sign in, and a second
 * column of claims would only be something to look past.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-4 py-12">
      <main className="w-full max-w-sm">{children}</main>

      <p className="mt-10 text-center text-[12px] text-faint">
        Built for the Full Stack Engineer assignment
      </p>
    </div>
  );
}
