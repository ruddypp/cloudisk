'use client';

import { forwardRef, useId } from 'react';

/**
 * The small set of controls every screen is built from.
 *
 * Deliberately not a component library: four elements with one variant axis
 * each is the whole surface this product needs, and keeping it that small is
 * what stops a dozen almost-identical buttons appearing over time.
 */

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-petrol text-petrol-ink hover:opacity-90 active:opacity-100',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken',
  ghost: 'text-muted hover:text-ink hover:bg-sunken',
  danger: 'text-wax border border-wax/35 hover:bg-wax-soft',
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
      // A loading button stays mounted and keeps its width, so the layout does
      // not jump while a request is in flight.
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-control font-medium',
        'transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm',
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
        'inline-block size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent',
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
      <label htmlFor={id} className="text-[13px] font-medium text-ink">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        // Announces the error to a screen reader without needing a live region.
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cx(
          'h-10 rounded-control border bg-surface px-3 text-sm text-ink',
          'placeholder:text-faint transition-colors',
          error ? 'border-wax' : 'border-line-strong focus:border-petrol',
          className,
        )}
        {...rest}
      />
      {error ? (
        <p id={`${id}-error`} className="text-[13px] text-wax">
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
 * The disclosure state of a file, and the only place amber appears in a resting
 * interface. Seeing amber anywhere means something is reachable from outside
 * the account.
 */
export function VisibilityBadge({ visibility }: { visibility: 'PRIVATE' | 'PUBLIC' }) {
  const isPublic = visibility === 'PUBLIC';

  return (
    <span
      className={cx(
        'eyebrow inline-flex items-center gap-1.5 rounded-full px-2 py-1',
        isPublic ? 'bg-amber-soft text-amber' : 'bg-sunken text-muted',
      )}
    >
      <span
        aria-hidden="true"
        className={cx('size-1.5 rounded-full', isPublic ? 'bg-amber' : 'bg-faint')}
      />
      {isPublic ? 'Shared' : 'Private'}
    </span>
  );
}

export function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-panel border border-line bg-surface', className)}>
      {children}
    </section>
  );
}

/** Inline failure notice. Always says what happened, never just that it did. */
export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-control border border-wax/30 bg-wax-soft px-3 py-2 text-[13px] text-wax"
    >
      {children}
    </p>
  );
}
