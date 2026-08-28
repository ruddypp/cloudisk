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
  // Google's side of the flow refused, or the round trip could not be matched
  // to the one this server started. Both are one message: there is nothing the
  // person can act on differently, and naming the difference would describe
  // the check to whoever tripped it.
  'google-failed': 'That Google sign-in could not be completed. Try again.',
  'google-unverified': 'Google has not verified that address, so it cannot be used to sign in.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const { reason } = await searchParams;
  return <AuthForm mode="signin" notice={reason ? NOTICES[reason] : undefined} />;
}
