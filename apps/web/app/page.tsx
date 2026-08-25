'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { Spinner } from '@/components/ui/primitives';

/**
 * The entry point only routes.
 *
 * Where a visitor belongs depends on whether the refresh cookie still yields a
 * session, which is not knowable until `AuthProvider` has asked. Rendering a
 * quiet placeholder for that moment avoids showing a sign-in page to someone
 * who is already signed in.
 */
export default function IndexPage() {
  const router = useRouter();
  const { status } = useAuth();

  useEffect(() => {
    if (status === 'loading') return;
    router.replace(status === 'authenticated' ? '/dashboard' : '/login');
  }, [status, router]);

  return (
    <div className="flex min-h-dvh items-center justify-center text-muted">
      <Spinner />
      <span className="sr-only">Loading</span>
    </div>
  );
}
