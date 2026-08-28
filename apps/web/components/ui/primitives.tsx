'use client';

import { forwardRef, useId } from 'react';
import { cx } from '@/lib/cx';

/**
 * The controls every screen is built from.
 *
 * Four elements with one variant axis each. Keeping the set this small is what
 * stops a dozen almost-identical buttons appearing over the life of a project.
 */

// Re-exported so a component file has one import for the whole toolkit.
export { cx };

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'destructive';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  // Honey means "this is the thing you came here to do". Exactly one button on
  // any screen wears it.
  primary: 'bg-honey text-honey-ink hover:brightness-[0.96] active:brightness-[0.92]',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken',
  ghost: 'text-muted hover:bg-sunken hover:text-ink',
  danger: 'text-alert hover:bg-alert-wash',
  // Filled red, for the button that actually destroys something once a dialog
  // has asked. `danger` above is the quieter one that opens that question.
  destructive: 'bg-alert text-surface hover:brightness-110 active:brightness-95',
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      // A loading button keeps its place and its width, so nothing on the page
      // moves while a request is in flight.
      disabled={disabled || loading}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-semibold',
        'transition-[background-color,color,filter] disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-9 px-3 text-[13px]' : 'h-11 px-5 text-sm',
        BUTTON_VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-block size-4 animate-spin rounded-full border-2 border-current border-t-transparent',
        className,
      )}
    />
  );
}

interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
}

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, hint, error, className, ...rest },
  ref,
) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        // Announced to a screen reader without needing a live region.
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cx(
          'h-11 rounded-control border bg-surface px-3.5 text-sm text-ink',
          'transition-colors placeholder:text-faint',
          error ? 'border-alert' : 'border-line-strong focus:border-ink',
          className,
        )}
        {...rest}
      />
      {error ? (
        <p id={`${id}-error`} className="text-[13px] text-alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[13px] text-faint">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

/**
 * Whether a file is reachable from outside the account.
 *
 * The two states are drawn asymmetrically rather than as two coloured chips:
 * shared gets a marker, private gets nothing at all. A screen with no markers
 * on it is a screen with nothing shared, readable without reading.
 */
export function ShareState({ shared, className }: { shared: boolean; className?: string }) {
  if (!shared) return null;

  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full bg-honey-wash px-2 py-0.5',
        'text-[11px] font-semibold text-honey-strong',
        className,
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-honey-strong" />
      Shared
    </span>
  );
}

/** Inline failure notice. Says what happened, never just that something did. */
export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-control bg-alert-wash px-3.5 py-2.5 text-[13px] text-alert">
      {children}
    </p>
  );
}
