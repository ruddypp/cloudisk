'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { VERIFICATION_CODE_LENGTH, verificationCodeSchema } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import {
  forgetPendingVerification,
  readPendingVerification,
  rememberPendingVerification,
} from '@/lib/pending-verification';
import { Button, ErrorNote } from '@/components/ui/primitives';
import { MailIcon } from '@/components/icons';
import { Wordmark } from '@/components/wordmark';

/**
 * Entering the six digits from the email.
 *
 * One input, not six boxes. Six boxes look tidy and then fight every person who
 * pastes a code, uses a password manager, or presses backspace at a boundary.
 * A single field with wide letter spacing reads the same and behaves the way
 * text fields behave.
 */
export function VerifyForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { verifyEmail, resendCode } = useAuth();

  const email = params.get('email') ?? '';
  const shouldResendOnArrival = params.get('resend') === '1';

  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  // Reads what the sign-up screen left behind, including the development code
  // when the server has no mail provider configured.
  useEffect(() => {
    const pending = readPendingVerification(email);
    if (!pending) return;
    setDevCode(pending.devCode ?? null);
    setCooldown(pending.resendAfter);
  }, [email]);

  // A plain one-second countdown, so the resend button says when it will work
  // instead of failing when pressed.
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((current) => current - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const requestCode = useCallback(async () => {
    setError(null);
    try {
      const pending = await resendCode(email);
      rememberPendingVerification(pending);
      setDevCode(pending.devCode ?? null);
      setCooldown(pending.resendAfter);
      setNotice('A new code is on its way.');
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : 'Could not send another code just now.',
      );
    }
  }, [email, resendCode]);

  /*
    Arriving from a sign-in attempt on an unverified account: there is no live
    code, because the last one was issued when the account was created and may
    be long gone. Asking for a fresh one immediately is what makes that path
    finish rather than dead-end.
  */
  const resendRequested = useRef(false);
  useEffect(() => {
    if (!shouldResendOnArrival || resendRequested.current || !email) return;
    resendRequested.current = true;
    void requestCode();
  }, [shouldResendOnArrival, email, requestCode]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();

    const parsed = verificationCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the code and try again.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await verifyEmail(email, parsed.data);
      forgetPendingVerification();
      router.push('/dashboard');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not check that code.');
      setSubmitting(false);
    }
  }

  if (!email) {
    return (
      <div className="w-full">
        <Wordmark className="mb-7" />
        <h1 className="text-[26px] font-bold tracking-tight text-ink">Nothing to verify</h1>
        <p className="mt-1.5 text-sm text-muted">
          Start from{' '}
          <Link href="/register" className="font-semibold text-ink underline decoration-honey decoration-2 underline-offset-4">
            creating an account
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="w-full">
      <header className="mb-8">
        <Wordmark className="mb-7" />

        <span className="mb-4 inline-flex size-11 items-center justify-center rounded-full bg-honey-wash text-honey-strong">
          <MailIcon className="size-5" />
        </span>

        <h1 className="text-[26px] font-bold tracking-tight text-ink">Check your email</h1>
        <p className="mt-1.5 text-sm text-muted">
          We sent a {VERIFICATION_CODE_LENGTH}-digit code to{' '}
          <span className="font-semibold text-ink">{email}</span>.
        </p>
      </header>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {notice ? (
          <p className="rounded-control bg-honey-wash px-3.5 py-2.5 text-[13px] text-ink">
            {notice}
          </p>
        ) : null}

        {devCode ? (
          <p className="rounded-control border border-dashed border-honey-line bg-honey-wash px-3.5 py-2.5 text-[13px] text-ink">
            This server has no mail provider configured, so the code is{' '}
            <span className="font-mono font-semibold">{devCode}</span>. It is also in the API log.
          </p>
        ) : null}

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="verification-code" className="text-[13px] font-semibold text-ink">
            Verification code
          </label>
          <input
            id="verification-code"
            name="code"
            // `one-time-code` is what lets a phone offer the code from the
            // message it just received.
            autoComplete="one-time-code"
            inputMode="numeric"
            autoFocus
            maxLength={VERIFICATION_CODE_LENGTH}
            // Pasting the code out of the email yields exactly six digits: the
            // email spaces them with letter-spacing rather than with space
            // characters, so nothing is lost to a truncating paste here.
            value={code}
            onChange={(event) => setCode(event.target.value)}
            className="h-14 rounded-control border border-line-strong bg-surface text-center font-mono text-2xl tracking-[0.4em] text-ink transition-colors focus:border-ink"
          />
        </div>

        <Button type="submit" loading={submitting} className="mt-2">
          Verify and continue
        </Button>
      </form>

      <p className="mt-7 text-[13px] text-muted">
        Nothing arrived?{' '}
        <button
          type="button"
          disabled={cooldown > 0}
          onClick={() => void requestCode()}
          className="font-semibold text-ink underline decoration-honey decoration-2 underline-offset-4 disabled:text-faint disabled:no-underline"
        >
          {cooldown > 0 ? `Send another in ${cooldown}s` : 'Send another'}
        </button>
      </p>
    </div>
  );
}
