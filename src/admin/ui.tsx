'use client';

import React, { useId, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import Dialog from '@/components/moderation/Dialog';
import { useToast } from '@/context/ToastContext';
import { AdminError } from './api';
import type { AdminCallInput, AdminCallName } from './calls';
import { useAdmin } from './context';
import { age, hoursSince } from './words';

export function PageHead({ title, intro, children }: { title: string; intro?: string; children?: React.ReactNode }) {
  return (
    <header className="adm-head">
      <div>
        <h1>{title}</h1>
        {intro && <p>{intro}</p>}
      </div>
      {children && <div className="adm-head-actions">{children}</div>}
    </header>
  );
}

export function Person({ username, name, avatarUrl }: { username: string | null; name?: string | null; avatarUrl?: string | null }) {
  return (
    <span className="adm-person">
      {avatarUrl ? <img src={avatarUrl} alt="" width={36} height={36} loading="lazy" /> : <span className="adm-initial" aria-hidden>{(name || username || '?').slice(0, 1).toUpperCase()}</span>}
      <span>
        {name && <strong>{name}</strong>}
        <span>{username ? `@${username}` : 'Deleted account'}</span>
      </span>
    </span>
  );
}

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'brand';
export function Tag({ tone = 'neutral', children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`adm-tag is-${tone}`}>{children}</span>;
}

/** How much of the 24 hours for an answer has passed. */
export function AgeMeter({ since }: { since: string }) {
  const hours = hoursSince(since);
  const late = hours >= 24;
  return (
    <span className={`adm-age${late ? ' is-late' : ''}`}>
      <span className="adm-age-line" aria-hidden><span style={{ width: `${Math.min(100, Math.max(2, (hours / 24) * 100))}%` }} /></span>
      <span>{late ? `Late, ${age(since)}` : age(since)}</span>
    </span>
  );
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: React.ReactNode }) {
  return (
    <div className="sinc-empty-state">
      <Icon size={28} aria-hidden className="adm-empty-icon" />
      <p className="sinc-empty-state-title">{title}</p>
      {children && <p className="sinc-empty-state-body">{children}</p>}
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="sinc-empty-state" role="alert">
      <p className="sinc-empty-state-title">This could not be loaded</p>
      <p className="sinc-empty-state-body">{error instanceof AdminError ? error.message : 'Check your connection and try again.'}</p>
      <button type="button" className="sinc-btn sinc-btn-secondary sinc-empty-action" onClick={onRetry}>Try again</button>
    </div>
  );
}

export function Loading({ rows = 5, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="adm-list" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="adm-row"><span className="sinc-skeleton adm-skeleton" style={{ width: `${70 - i * 7}%` }} /></div>
      ))}
    </div>
  );
}

export function SelectField({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <label className="sinc-field">
      <span className="sinc-field-label">{label}</span>
      <select className="sinc-input" value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
  );
}

interface ActionDialogProps<N extends AdminCallName> {
  onClose: () => void;
  title: string;
  description?: string;
  confirm: string;
  tone?: 'default' | 'danger';
  call: N;
  /** Builds the request; `reason` is what was typed. */
  input: (reason: string) => AdminCallInput<N>;
  /** Label of the reason field. Leave out when no reason is needed. */
  reason?: { label: string; hint?: string };
  /** For the most serious actions: this has to be typed exactly. */
  typeToConfirm?: string;
  /** Fields below the reason; `children` come above it. */
  after?: React.ReactNode;
  ready?: boolean;
  success: string;
  onDone: () => void;
  children?: React.ReactNode;
}

/** One dialog for every change: optional fields, a reason, a stronger confirmation, and clear results. */
export function ActionDialog<N extends AdminCallName>({ open, ...props }: ActionDialogProps<N> & { open: boolean }) {
  return open ? <OpenActionDialog {...props} /> : null; // mounted anew each time, so nothing typed before is left
}

function OpenActionDialog<N extends AdminCallName>({ onClose, title, description, confirm, tone = 'default', call, input, reason, typeToConfirm, after, ready = true, success, onDone, children }: ActionDialogProps<N>) {
  const { run, askingCode } = useAdmin();
  const toast = useToast();
  const [text, setText] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The same id for every try of this dialog, so a double click or a retry cannot act twice.
  const [requestId] = useState(() => crypto.randomUUID());
  const id = useId();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (reason && text.trim().length < 5) return setError('Write a reason of at least 5 characters.');
    if (typeToConfirm && typed.trim() !== typeToConfirm) return setError(`Type ${typeToConfirm} to confirm.`);
    setBusy(true);
    setError('');
    try {
      const result = await run(call, input(text.trim()), requestId);
      if (result.unfinished) toast.warning(`${success}. One step is not finished yet; run it again from the overview.`, 8000);
      else toast.success(success);
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This did not work. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!askingCode}
      title={title}
      description={description}
      tone={tone}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button type="button" className="sinc-btn sinc-btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form={id} className={`sinc-btn ${tone === 'danger' ? 'sinc-btn-danger' : 'sinc-btn-primary'}`} disabled={busy || !ready}>{busy ? 'Working' : confirm}</button>
        </>
      }
    >
      <form id={id} onSubmit={submit} noValidate className="adm-form">
        {children}
        {reason && (
          <label className="sinc-field">
            <span className="sinc-field-label">{reason.label}</span>
            <textarea className="sinc-textarea" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            {reason.hint && <span className="adm-hint">{reason.hint}</span>}
          </label>
        )}
        {after}
        {typeToConfirm && (
          <label className="sinc-field">
            <span className="sinc-field-label">Type {typeToConfirm} to confirm</span>
            <input className="sinc-input" autoComplete="off" autoCapitalize="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        )}
        {error && <p className="sinc-form-error" role="alert">{error}</p>}
      </form>
    </Dialog>
  );
}
