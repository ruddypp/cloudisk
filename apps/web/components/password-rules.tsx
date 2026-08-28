'use client';

import { PASSWORD_RULES } from '@sfs/contracts';
import { CheckIcon } from '@/components/icons';
import { cx } from '@/lib/cx';

/**
 * The password policy, ticked off as it is met.
 *
 * The rules come from the same list the API validates against, so this cannot
 * promise something the server will then refuse. Shown from the first keystroke
 * and never as an error: a requirement that has not been met yet is not a
 * mistake, it is the next thing to type.
 */
export function PasswordRules({ value }: { value: string }) {
  return (
    <ul className="flex flex-col gap-1">
      {PASSWORD_RULES.map((rule) => {
        const met = rule.test.test(value);

        return (
          <li
            key={rule.id}
            className={cx(
              'flex items-center gap-2 text-[12px] transition-colors',
              met ? 'text-ink' : 'text-faint',
            )}
          >
            <span
              aria-hidden="true"
              className={cx(
                'flex size-4 items-center justify-center rounded-full transition-colors',
                met ? 'bg-honey text-honey-ink' : 'border border-line-strong',
              )}
            >
              {met ? <CheckIcon className="size-3" /> : null}
            </span>
            {rule.label}
            {/* Announced once, when it flips, rather than on every keystroke. */}
            <span className="sr-only">{met ? ' — met' : ' — not met yet'}</span>
          </li>
        );
      })}
    </ul>
  );
}
