import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VerifyForm } from '@/components/verify-form';

export const metadata: Metadata = { title: 'Check your email' };

/**
 * The code screen.
 *
 * Wrapped in Suspense because the form reads the address from the query string,
 * and `useSearchParams` suspends during prerender.
 */
export default function VerifyPage() {
  return (
    <Suspense fallback={<div className="h-64" aria-hidden="true" />}>
      <VerifyForm />
    </Suspense>
  );
}
