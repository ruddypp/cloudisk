'use client';

import { useState } from 'react';
import {
  ABUSE_REASONS,
  ABUSE_REASON_LABELS,
  type AbuseReason,
  type AbuseReportAcknowledgement,
} from '@sfs/contracts';
import { API_BASE_URL } from '@/lib/config';
import { Button, ErrorNote } from '@/components/ui/primitives';

/**
 * Reporting a shared file.
 *
 * The OWASP File Upload Cheat Sheet asks that a service hosting user files let
 * people report illegal content and let copyright owners report abuse. This is
 * that route, put where the only people who can see the file will find it.
 *
 * Folded away by default. It should be reachable in one click and invisible
 * until then — a report link competing with the download button would suggest
 * the file is suspect before anyone has looked at it.
 */

type State = 'closed' | 'open' | 'sending' | 'sent';

export function ReportFile({
  token,
  label = 'file',
}: {
  token: string;
  /** What the link points at, so the wording matches what is on screen. */
  label?: 'file' | 'folder';
}) {
  const [state, setState] = useState<State>('closed');
  const [reference, setReference] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setState('sending');

    const form = new FormData(event.currentTarget);
    const contactEmail = String(form.get('contactEmail') ?? '').trim();

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/shares/${token}/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: String(form.get('reason') ?? 'OTHER') as AbuseReason,
          details: String(form.get('details') ?? '').trim() || undefined,
          ...(contactEmail ? { contactEmail } : {}),
        }),
      });

      if (!response.ok) {
        setError(
          response.status === 429
            ? 'Too many reports from here. Try again later.'
            : 'The report could not be sent. Try again.',
        );
        setState('open');
        return;
      }

      const acknowledgement = (await response.json()) as AbuseReportAcknowledgement;
      setReference(acknowledgement.reference);
      setState('sent');
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
      setState('open');
    }
  }

  if (state === 'sent') {
    return (
      <div className="rounded-control bg-sunken px-3.5 py-3">
        <p className="text-[13px] font-semibold text-ink">Report received</p>
        <p className="mt-1 text-[12px] text-muted">
          Someone will look at this file. Your reference is{' '}
          <code className="font-mono text-ink">{reference?.slice(0, 8)}</code>.
        </p>
      </div>
    );
  }

  if (state === 'closed') {
    return (
      <button
        type="button"
        onClick={() => setState('open')}
        className="text-[12px] text-faint underline decoration-line-strong underline-offset-4 transition-colors hover:text-muted"
      >
        Report this {label}
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="rounded-control bg-sunken p-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[13px] font-semibold text-ink">Report this {label}</h2>
        <button
          type="button"
          onClick={() => setState('closed')}
          className="text-[12px] text-faint hover:text-muted"
        >
          Cancel
        </button>
      </div>

      {error ? (
        <div className="mt-2.5">
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : null}

      <label htmlFor="report-reason" className="mt-3 block text-[12px] font-medium text-muted">
        What is wrong with it?
      </label>
      <select
        id="report-reason"
        name="reason"
        defaultValue="COPYRIGHT"
        className="mt-1 h-10 w-full rounded-control border border-line-strong bg-surface px-2.5 text-[13px] text-ink"
      >
        {ABUSE_REASONS.map((reason) => (
          <option key={reason} value={reason}>
            {ABUSE_REASON_LABELS[reason]}
          </option>
        ))}
      </select>

      <label htmlFor="report-details" className="mt-3 block text-[12px] font-medium text-muted">
        Anything else we should know? <span className="text-faint">Optional</span>
      </label>
      <textarea
        id="report-details"
        name="details"
        rows={3}
        maxLength={2000}
        className="mt-1 w-full resize-y rounded-control border border-line-strong bg-surface px-2.5 py-2 text-[13px] text-ink"
      />

      <label htmlFor="report-email" className="mt-3 block text-[12px] font-medium text-muted">
        Your email <span className="text-faint">Optional, so we can follow up</span>
      </label>
      <input
        id="report-email"
        name="contactEmail"
        type="email"
        className="mt-1 h-10 w-full rounded-control border border-line-strong bg-surface px-2.5 text-[13px] text-ink"
      />

      <Button type="submit" size="sm" loading={state === 'sending'} className="mt-3.5 w-full">
        Send report
      </Button>
    </form>
  );
}
