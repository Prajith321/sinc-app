'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileText, ImageIcon } from 'lucide-react';
import type { ReportTargetType } from '@sinc/shared';
import { adminCall, adminFile, adminKey } from '../api';
import { useAdmin } from '../context';
import { MeasureDialog, type Measure } from '../measures';
import type { HistoryEntry, Report, Suspension } from '../types';
import { AgeMeter, LoadError, Loading, Person, Tag } from '../ui';
import { actionName, formatDateTime, REASON_NAME, STATE_NAME, TYPE_NAME } from '../words';

/** A post shared in a chat is stored as data; everything else is the words themselves. */
function words(body: string | null): string {
  if (!body?.startsWith('{"type":"shared_post"')) return body ?? '';
  try {
    const post = JSON.parse(body) as { content?: string; text?: string };
    return `Shared a post: ${post.content ?? post.text ?? 'open it in SINC to see it'}`;
  } catch {
    return body;
  }
}

function ReportedFile({ type, id, file }: { type: ReportTargetType; id: string; file: { n: number; name: string; mime: string } }) {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<'closed' | 'loading' | 'open'>('closed');
  const [error, setError] = useState('');
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const open = async () => {
    setState('loading');
    setError('');
    try {
      setUrl(await adminFile({ p_type: type, p_id: id, p_n: file.n }));
      setState('open');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This file could not be opened.');
      setState('closed');
    }
  };
  if (state !== 'open') {
    return (
      <div>
        <button type="button" className="adm-file" onClick={open} disabled={state === 'loading'}>
          {file.mime.startsWith('image/') ? <ImageIcon size={20} aria-hidden /> : <FileText size={20} aria-hidden />}
          <span>{file.name}</span>
          <strong>{state === 'loading' ? 'Opening' : 'Show'}</strong>
        </button>
        {error && <p className="sinc-form-error" role="alert">{error}</p>}
      </div>
    );
  }
  if (file.mime.startsWith('image/')) return <img src={url} alt={`Reported file ${file.name}`} className="adm-media" />;
  if (file.mime.startsWith('video/')) return <video src={url} controls className="adm-media" />;
  if (file.mime.startsWith('audio/')) return <audio src={url} controls className="adm-media" />;
  return <a className="adm-file" href={url} download={file.name}><FileText size={20} aria-hidden /><span>{file.name}</span><strong>Save</strong></a>;
}

export function SuspensionNote({ suspension }: { suspension: Suspension }) {
  return (
    <p className="adm-note is-bad">
      <strong>{suspension.ends_at ? `Suspended until ${formatDateTime(suspension.ends_at)}` : 'Suspended permanently'}</strong>
      {suspension.by && ` by @${suspension.by}`}. {suspension.reason}
    </p>
  );
}

export function History({ entries }: { entries: HistoryEntry[] }) {
  if (!entries.length) return <p className="adm-small">The team has not taken any action about this member before.</p>;
  return (
    <ul className="adm-history">
      {entries.map((h) => (
        <li key={h.id}>
          <strong>{actionName(h.action)}{h.details.days ? ` for ${h.details.days} ${h.details.days === 1 ? 'day' : 'days'}` : ''}{h.details.content_type && h.action === 'remove_content' ? `: ${TYPE_NAME[h.details.content_type].toLowerCase()}` : ''}</strong>
          {h.reason && <span>{h.reason}</span>}
          <span className="adm-small">{formatDateTime(h.created_at)}{h.actor_username ? ` by @${h.actor_username}` : ''}</span>
        </li>
      ))}
    </ul>
  );
}

export function ReportDetail({ type, id, back, onDecided }: { type: string; id: string; back: string; onDecided: () => void }) {
  const { me, can } = useAdmin();
  const queryClient = useQueryClient();
  const [measure, setMeasure] = useState<Measure | null>(null);
  const report = useQuery({
    queryKey: adminKey('report', type, id),
    queryFn: () => adminCall<Report>('report', { p_type: type as ReportTargetType, p_id: id }),
  });
  const backLink = <Link href={back} scroll={false} className="adm-back"><ArrowLeft size={18} aria-hidden /> All reports</Link>;
  if (report.isPending) return <>{backLink}<Loading rows={4} label="Loading the report" /></>;
  if (report.isError) return <>{backLink}<LoadError error={report.error} onRetry={() => report.refetch()} /></>;

  const r = report.data;
  const undecided = r.state !== 'completed';
  const owner = me.role === 'owner';
  const colleague = Boolean(r.person?.on_team);
  const mayDecide = undecided && (owner || r.state === 'waiting');
  const first = r.reports[0];
  // Ordered from lightest to heaviest. What a role or this person's team place rules out is not offered.
  const measures: [Measure, string, boolean][] = [
    ['no_violation', 'No violation', owner || !colleague],
    ['remove_content', 'Remove', Boolean(r.content) && !colleague && can('remove_content')],
    ['warn_member', 'Warn', Boolean(r.person) && !colleague && can('warn_member')],
    ['suspend_member', 'Suspend', Boolean(r.person) && !colleague && can('suspend_member')],
    ['ask_owner', 'Ask an owner', !owner && can('ask_owner')],
    ['ban_member', 'Suspend permanently', Boolean(r.person) && !colleague && can('ban_member')],
    ['delete_account', 'Delete account', Boolean(r.person) && !colleague && can('delete_account')],
  ];

  return (
    <article className="adm-detail">
      {backLink}
      <header className="adm-spread">
        <h2 tabIndex={-1}>{TYPE_NAME[r.target_type]}</h2>
        <Tag tone={r.state === 'completed' ? 'good' : r.state === 'owner' ? 'brand' : 'neutral'}>{STATE_NAME[r.state]}</Tag>
      </header>
      {undecided && <AgeMeter since={first.created_at} />}

      <div className="adm-content">
        <div className="adm-spread">
          {r.person
            ? <Link className="adm-person-link" href={`/admin/members/${r.person.id}`}><Person username={r.person.username} name={r.person.name} avatarUrl={r.target_type === 'profile' ? null : r.person.avatar_url} /></Link>
            : <Person username={null} />}
          {r.content && <time className="adm-small" dateTime={r.content.created_at}>{formatDateTime(r.content.created_at)}</time>}
        </div>
        {r.content ? (
          <>
            {r.content.body && <p className="adm-body">{words(r.content.body)}</p>}
            {r.content.files.map((f) => <ReportedFile key={f.n} type={r.target_type} id={r.target_id} file={f} />)}
            {r.target_type === 'message' && <p className="adm-small">Only this message is shown. Opening a file from it is written in the activity log.</p>}
            {r.content.place && <p className="adm-small">In {r.content.place}</p>}
          </>
        ) : r.removed ? (
          <>
            {r.removed.body && <p className="adm-body">{words(r.removed.body)}</p>}
            <p className="adm-small">Removed {formatDateTime(r.removed.removed_at)}{r.removed.by ? ` by @${r.removed.by}` : ''}.{r.removed.file_count ? ` ${r.removed.file_count} ${r.removed.file_count === 1 ? 'file was' : 'files were'} deleted.` : ''} The text is kept for 90 days.</p>
          </>
        ) : <p className="adm-small">This was deleted and can no longer be shown.</p>}
      </div>

      {colleague && <p className="adm-note">This person is on the SINC team. {owner ? 'To act against them, remove them from the team first.' : 'Only an owner can decide this.'}</p>}

      <section>
        <h3>{r.reports.length === 1 ? 'Reported once' : `Reported ${r.reports.length} times`}</h3>
        <ul className="adm-history">
          {r.reports.map((x) => (
            <li key={x.id}>
              <strong>{REASON_NAME[x.reason]}</strong>
              {x.details && <span>{x.details}</span>}
              <span className="adm-small">{formatDateTime(x.created_at)}{x.origin !== 'member' ? `, from the team${x.raised_by ? ` (@${x.raised_by})` : ''}` : ''}</span>
            </li>
          ))}
        </ul>
      </section>
      {r.log.length > 0 && (
        <section>
          <h3>Decisions</h3>
          <ul className="adm-history">
            {r.log.map((l) => (
              <li key={l.id}><strong>{actionName(l.action)}{l.details.days ? ` for ${l.details.days} days` : ''}</strong>{l.reason && <span>{l.reason}</span>}<span className="adm-small">{formatDateTime(l.created_at)}{l.by ? ` by @${l.by}` : ''}</span></li>
            ))}
          </ul>
        </section>
      )}
      {r.person && (
        <section>
          <h3>Before this</h3>
          {r.suspension && <SuspensionNote suspension={r.suspension} />}
          <History entries={r.history} />
        </section>
      )}

      {mayDecide ? (
        <div className="adm-decide" role="group" aria-label="Decide">
          {measures.filter(([, , show]) => show).map(([m, label]) => (
            <button key={m} type="button" className={`sinc-btn ${m === 'ban_member' || m === 'delete_account' ? 'sinc-btn-danger' : 'sinc-btn-secondary'}`} onClick={() => setMeasure(m)}>{label}</button>
          ))}
        </div>
      ) : undecided && <p className="adm-note">An owner will decide this.</p>}
      <MeasureDialog
        measure={measure} person={r.person} report={{ type: r.target_type, id: r.target_id, removable: Boolean(r.content) && !colleague }}
        onClose={() => setMeasure(null)}
        onDone={() => {
          void queryClient.invalidateQueries({ queryKey: adminKey(), predicate: (q) => q.queryKey[1] !== 'session' });
          onDecided();
        }}
      />
    </article>
  );
}
