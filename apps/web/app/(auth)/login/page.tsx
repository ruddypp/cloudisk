import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth-form';

export const metadata: Metadata = { title: 'Sign in' };

/**
 * A person can arrive here three ways: on purpose, by being signed out, or
 * because their session expired underneath them. The third deserves an
 * explanation — otherwise the app looks like it lost their work for no reason.
 */
const NOTICES: Record<string, string> = {
  'session-expired': 'Your session ended. Sign in again to get back to your files.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const { reason } = await searchParams;
  return <AuthForm mode="signin" notice={reason ? NOTICES[reason] : undefined} />;
}
