'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { loginRequestSchema, registerRequestSchema, PASSWORD_MIN_LENGTH } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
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

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const form = new FormData(event.currentTarget);
    const input = {
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
      ...(mode === 'signup' ? { displayName: String(form.get('displayName') ?? '') } : {}),
    };

    // The same schema the API validates with, so the rules cannot disagree.
    const schema = mode === 'signup' ? registerRequestSchema : loginRequestSchema;
    const parsed = schema.safeParse(
      mode === 'signup' && !input.displayName ? { ...input, displayName: undefined } : input,
    );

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
        await signUp(parsed.data as never);
      } else {
        await signIn(parsed.data as never);
      }
      router.push('/dashboard');
    } catch (error) {
      if (error instanceof ApiError) {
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
      <header className="mb-8">
        <Wordmark className="mb-7" />

        <h1 className="text-[26px] font-bold tracking-tight text-ink">{copy.heading}</h1>
        <p className="mt-1.5 text-sm text-muted">{copy.lede}</p>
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
          hint={
            mode === 'signup'
              ? `At least ${PASSWORD_MIN_LENGTH} characters, with a letter and a number.`
              : undefined
          }
          error={fieldErrors['password']}
        />

        <Button type="submit" loading={submitting} className="mt-2">
          {copy.submit}
        </Button>
      </form>

      <p className="mt-7 text-[13px] text-muted">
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
