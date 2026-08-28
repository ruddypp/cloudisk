'use client';

import { useEffect, useState } from 'react';
import { PASSWORD_RULES, type UserPreferences } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useAccount } from '@/lib/use-account';
import { QuotaMeter } from '@/components/quota-meter';
import { PasswordRules } from '@/components/password-rules';
import { Modal, ModalActions } from '@/components/ui/modal';
import { Button, ErrorNote, cx } from '@/components/ui/primitives';

/**
 * How the app behaves, and the account's security.
 *
 * Three sections, not three screens: everything here is short, and paging
 * between one-field forms costs more attention than reading them in a column.
 * The order is by how often it is touched — what opens where, then the
 * password, then how much room is left.
 */
export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, storage } = useAuth();
  const { updateProfile } = useAccount();

  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function savePreference(patch: Partial<UserPreferences>) {
    const key = Object.keys(patch)[0] ?? '';
    setSaving(key);
    setError(null);
    try {
      // Applied on selection, not behind a save button. Every value here is
      // reversible in one click, so confirming the change is ceremony.
      await updateProfile({ preferences: patch });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save that preference.');
    } finally {
      setSaving(null);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Settings">
      <div className="flex flex-col gap-6">
        <Section title="Uploads and layout">
          <Choice
            label="New files start as"
            value={user?.preferences.defaultVisibility ?? 'PRIVATE'}
            busy={saving === 'defaultVisibility'}
            options={[
              { value: 'PRIVATE', label: 'Private' },
              { value: 'PUBLIC', label: 'Shared' },
            ]}
            onChange={(value) =>
              void savePreference({ defaultVisibility: value as 'PRIVATE' | 'PUBLIC' })
            }
          />

          <Choice
            label="Open my files in"
            value={user?.preferences.defaultView ?? 'grid'}
            busy={saving === 'defaultView'}
            options={[
              { value: 'grid', label: 'Grid' },
              { value: 'list', label: 'List' },
            ]}
            onChange={(value) => void savePreference({ defaultView: value as 'grid' | 'list' })}
          />
        </Section>

        <Section title="Password">
          <ChangePassword onDone={() => setError(null)} />
        </Section>

        <Section title="Storage">
          <QuotaMeter usage={storage} />
        </Section>

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <ModalActions>
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Done
          </Button>
        </ModalActions>
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="field-label">{title}</h3>
      {children}
    </section>
  );
}

/** A labelled pair of mutually exclusive choices, drawn as a segmented control. */
function Choice({
  label,
  value,
  options,
  busy,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  busy: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] text-ink">{label}</span>

      <div
        role="group"
        aria-label={label}
        className={cx('flex gap-0.5 rounded-full bg-sunken p-0.5', busy && 'opacity-60')}
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            disabled={busy}
            onClick={() => onChange(option.value)}
            className={cx(
              'rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors',
              value === option.value ? 'bg-surface text-ink shadow-sm' : 'text-muted',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Changing the password ends every other session, and the form says so before
 * it happens rather than reporting it afterwards.
 */
function ChangePassword({ onDone }: { onDone: () => void }) {
  const { changePassword } = useAccount();

  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) return;
    setCurrent('');
    setNext('');
    setConfirm('');
    setError(null);
  }, [open]);

  const rulesMet = PASSWORD_RULES.every((rule) => rule.test.test(next));
  const matches = next.length > 0 && next === confirm;

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] text-muted">
          {done ? 'Password changed. Other devices were signed out.' : 'Last changed by you.'}
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
          Change
        </Button>
      </div>
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!rulesMet || !matches) return;

    setSaving(true);
    setError(null);
    try {
      await changePassword({ currentPassword: current, newPassword: next });
      setDone(true);
      setOpen(false);
      onDone();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not change your password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <PasswordField
        label="Current password"
        value={current}
        autoComplete="current-password"
        onChange={setCurrent}
      />
      <PasswordField
        label="New password"
        value={next}
        autoComplete="new-password"
        onChange={setNext}
      />
      <PasswordRules value={next} />
      <PasswordField
        label="Retype new password"
        value={confirm}
        autoComplete="new-password"
        onChange={setConfirm}
        error={confirm.length > 0 && !matches ? 'Both passwords must match' : undefined}
      />

      <p className="text-[12px] text-faint">
        Every other device signed in to this account will be signed out.
      </p>

      {error ? <ErrorNote>{error}</ErrorNote> : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={saving} disabled={!rulesMet || !matches}>
          Change password
        </Button>
      </div>
    </form>
  );
}

function PasswordField({
  label,
  value,
  autoComplete,
  error,
  onChange,
}: {
  label: string;
  value: string;
  autoComplete: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const id = `pw-${label.replace(/\s+/g, '-').toLowerCase()}`;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink">
        {label}
      </label>
      <input
        id={id}
        type="password"
        value={value}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        className={cx(
          'h-11 rounded-control border bg-surface px-3.5 text-sm text-ink transition-colors',
          error ? 'border-alert' : 'border-line-strong focus:border-ink',
        )}
      />
      {error ? <p className="text-[13px] text-alert">{error}</p> : null}
    </div>
  );
}
