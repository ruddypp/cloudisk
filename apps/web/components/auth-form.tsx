'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { loginRequestSchema, registerFormSchema } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { rememberPendingVerification } from '@/lib/pending-verification';
import { GoogleSignInButton } from '@/components/google-sign-in';
import { PasswordRules } from '@/components/password-rules';
import { Button, ErrorNote, Field } from '@/components/ui/primitives';
import { Wordmark } from '@/components/wordmark';

/**
 * The sign-in and sign-up form.
 *
 * One component for both, because they differ by exactly one field and one
 * verb. Two near-identical files would drift apart the first time either is
 * touched.
 */

type Mode = 'signin' | 'signup';

const COPY = {
  signin: {
    heading: 'Welcome back',
    lede: 'Sign in to get to your files.',
    submit: 'Sign in',
    switchPrompt: 'No account yet?',
    switchAction: 'Create one',
    switchHref: '/register',
  },
  signup: {
    heading: 'Create an account',
    lede: 'Every file starts private. You decide what gets shared.',
    submit: 'Create account',
    switchPrompt: 'Already have an account?',
    switchAction: 'Sign in',
    switchHref: '/login',
  },
} as const;

export function AuthForm({ mode, notice }: { mode: Mode; notice?: string }) {
  const router = useRouter();
  const { signIn, signUp } = useAuth();
  const copy = COPY[mode];

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  /** Held in state so the rules can tick off as the password is typed. */
  const [password, setPassword] = useState('');

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '');
    const displayName = String(form.get('displayName') ?? '');

    const input =
      mode === 'signup'
        ? {
            email,
            password,
            confirmPassword: String(form.get('confirmPassword') ?? ''),
            ...(displayName ? { displayName } : {}),
          }
        : { email, password: String(form.get('password') ?? '') };

    // The same schema the API validates with, so the rules cannot disagree —
    // plus the retyped password, which never leaves the browser.
    const parsed =
      mode === 'signup' ? registerFormSchema.safeParse(input) : loginRequestSchema.safeParse(input);

    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (typeof field === 'string' && !errors[field]) errors[field] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const { confirmPassword: _confirm, ...request } = parsed.data as {
          confirmPassword: string;
        } & Parameters<typeof signUp>[0];

        const pending = await signUp(request);
        // Carries the address — and, on a server with no mail provider, the
        // code itself — to the screen that asks for it.
        rememberPendingVerification(pending);
        router.push(`/verify?email=${encodeURIComponent(pending.email)}`);
        return;
      }

      await signIn(parsed.data as never);
      router.push('/dashboard');
    } catch (error) {
      if (error instanceof ApiError) {
        /*
          An account that exists but has never answered its own email is not a
          failed sign-in; it is an unfinished sign-up. Sending them to the code
          screen is the only useful thing to do with that answer.
        */
        if (error.code === 'EMAIL_NOT_VERIFIED') {
          router.push(`/verify?email=${encodeURIComponent(email)}&resend=1`);
          return;
        }

        // Prefer the field the API named; fall back to a form-level message.
        const emailProblem = error.fieldError('email');
        const passwordProblem = error.fieldError('password');

        if (emailProblem || passwordProblem) {
          setFieldErrors({
            ...(emailProblem ? { email: emailProblem } : {}),
            ...(passwordProblem ? { password: passwordProblem } : {}),
          });
        } else {
          setFormError(messageFor(error));
        }
      } else {
        setFormError('Something went wrong. Try again.');
      }
      setSubmitting(false);
    }
  }

  return (
    <div className="w-full">
      <header className="mb-9">
        {/* Repeated on the left because the panel beside it is not there on a
            phone, and a sign-in page with no name on it could be anyone's. */}
        <Wordmark className="mb-8 lg:hidden" />

        <h1 className="text-[30px] font-bold leading-tight tracking-tight text-ink">
          {copy.heading}
        </h1>
        <p className="mt-2 text-sm text-muted">{copy.lede}</p>
      </header>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {/*
          A notice, not an error: nothing went wrong, the session simply ran its
          course. Drawn calmly so it reads as information rather than a failure.
        */}
        {notice ? (
          <p className="rounded-control bg-honey-wash px-3.5 py-2.5 text-[13px] text-ink">
            {notice}
          </p>
        ) : null}

        {formError ? <ErrorNote>{formError}</ErrorNote> : null}

        {mode === 'signup' ? (
          <Field
            label="Name"
            name="displayName"
            autoComplete="name"
            placeholder="Optional"
            error={fieldErrors['displayName']}
          />
        ) : null}

        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          autoFocus
          error={fieldErrors['email']}
        />

        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors['password']}
        />

        {mode === 'signup' ? (
          <>
            <PasswordRules value={password} />

            <Field
              label="Retype password"
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              required
              error={fieldErrors['confirmPassword']}
            />
          </>
        ) : null}

        <Button type="submit" loading={submitting} className="mt-2">
          {copy.submit}
        </Button>

        <GoogleSignInButton />
      </form>

      <p className="mt-8 border-t border-line pt-6 text-[13px] text-muted">
        {copy.switchPrompt}{' '}
        <Link
          href={copy.switchHref}
          className="font-semibold text-ink underline decoration-honey decoration-2 underline-offset-4"
        >
          {copy.switchAction}
        </Link>
      </p>
    </div>
  );
}

function messageFor(error: ApiError): string {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'That email and password do not match an account.';
    case 'EMAIL_ALREADY_REGISTERED':
      return 'An account already uses that email. Sign in instead.';
    case 'RATE_LIMIT_EXCEEDED':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'NETWORK_ERROR':
      return error.message;
    default:
      return 'Something went wrong. Try again.';
  }
}
