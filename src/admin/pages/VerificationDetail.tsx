'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Circle } from 'lucide-react';
import { DOMAINS, professionLabel, profileCompletion } from '@sinc/shared';
import { useToast } from '@/context/ToastContext';
import { adminCall, adminKey } from '../api';
import type { AdminCallInput } from '../calls';
import { useAdmin } from '../context';
import type { Reviewer, VerificationRequest } from '../types';
import { ActionDialog, LoadError, Loading, Person, SelectField, Tag } from '../ui';
import { EVENT_NAME, formatDate, formatDateTime, REQUEST_STATUS_NAME, REQUEST_TONE, ROLE_NAME, SOURCE_NAME } from '../words';

type Decision = Exclude<AdminCallInput<'verification-decide'>['p_decision'], 'start'>;
type Opened = Decision | 'note' | 'assign' | null;
const STEP_NAMES = profileCompletion({}).steps.filter((s) => s.required);
const MEMBER_READS = 'The member reads this. Do not name anyone on the team.';

const DECISIONS: Record<Decision, { title: (who: string) => string; description: string; confirm: string; success: string; label: string }> = {
  approve: { title: (who) => `Give ${who} the verified badge`, description: 'Everyone sees the badge next to their name. They are told.', confirm: 'Approve', success: 'Approved', label: 'How you checked' },
  ask_info: { title: (who) => `Ask ${who} for information`, description: 'Their request waits until they answer on their profile.', confirm: 'Send question', success: 'Question sent', label: 'What you need to know' },
  decline: { title: (who) => `Decline the request of ${who}`, description: 'They are told why and can ask again after 7 days.', confirm: 'Decline', success: 'Declined', label: 'Reason' },
  revoke: { title: (who) => `Remove the verified badge of ${who}`, description: 'It disappears everywhere at once. They are told why and can ask again after 7 days.', confirm: 'Remove the badge', success: 'Badge removed', label: 'Reason' },
};

export function VerificationDetail({ id, back, other }: { id: string; back: string; other: (id: string) => string }) {
  const { me, can, run } = useAdmin();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState<Opened>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useQuery({ queryKey: adminKey('verification-request', id), queryFn: () => adminCall<VerificationRequest>('verification-request', { p_id: id }), refetchInterval: 60_000 });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: adminKey(), predicate: (q) => !['session', 'member-search'].includes(String(q.queryKey[1])) });
  const backLink = <Link href={back} scroll={false} className="adm-back"><ArrowLeft size={18} aria-hidden /> All requests</Link>;
  if (request.isPending) return <div className="adm-detail">{backLink}<Loading rows={5} label="Loading the request" /></div>;
  if (!request.data) return <div className="adm-detail">{backLink}<LoadError error={request.error} onRetry={() => request.refetch()} /></div>;

  const r = request.data;
  const who = `@${r.person.username}`;
  const isOpen = r.status === 'pending' || r.status === 'in_review' || r.status === 'needs_info';
  const lead = can('assign_verification');
  const mine = r.assigned_to?.id === me.id;
  const free = !r.assigned_to || mine || lead;
  const missing = STEP_NAMES.filter((s) => !r.steps[s.key]);
  const overrides = can('override_verification');
  const approvable = !r.suspended && (overrides || missing.length === 0);
  const open = (what: Opened) => { setNote(''); setOpened(what); };
  /** For steps that need no text: taking a request and giving it back. */
  const now = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'This did not work. Try again in a moment.');
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const start = () => now(() => run('verification-decide', { p_id: id, p_decision: 'start' }), 'You are reviewing this request');
  const giveBack = () => now(() => run('verification-assign', { p_id: id, p_user_id: null }), 'Back in the queue');

  const actions: [string, () => void, boolean, 'sinc-btn-primary' | 'sinc-btn-secondary' | 'sinc-btn-danger'][] = [
    ['Start review', () => void start(), isOpen && free && r.status !== 'needs_info' && (r.status === 'pending' || !r.assigned_to), 'sinc-btn-primary'],
    ['Approve', () => open('approve'), isOpen && free && approvable, r.status === 'pending' ? 'sinc-btn-secondary' : 'sinc-btn-primary'],
    ['Approve after all', () => open('approve'), r.status === 'declined' && r.newest && overrides && !r.suspended, 'sinc-btn-secondary'],
    ['Ask for information', () => open('ask_info'), isOpen && free && r.status !== 'needs_info', 'sinc-btn-secondary'],
    ['Decline', () => open('decline'), isOpen && free, 'sinc-btn-secondary'],
    ['Assign', () => open('assign'), isOpen && lead, 'sinc-btn-secondary'],
    ['Give back', () => void giveBack(), isOpen && mine && !lead, 'sinc-btn-secondary'],
    ['Add a note', () => open('note'), true, 'sinc-btn-secondary'],
    ['Remove the badge', () => open('revoke'), r.status === 'approved' && can('revoke_verification'), 'sinc-btn-danger'],
  ];
  const decision = opened && opened !== 'note' && opened !== 'assign' ? opened : null;
  const person = <Person username={r.person.username} name={r.person.name} avatarUrl={r.person.avatar_url} />;

  return (
    <article className="adm-detail">
      {backLink}
      <header className="adm-request-head">
        {can('view_member') ? <Link className="adm-person-link" href={`/admin/members/${r.person.id}`}>{person}</Link> : person}
        <span className="adm-row-tags">
          <Tag tone={REQUEST_TONE[r.status]}>{REQUEST_STATUS_NAME[r.status]}</Tag>
          {r.is_verified && <Tag tone="good">Has the badge</Tag>}
          {r.suspended && <Tag tone="bad">Suspended</Tag>}
          {r.person.on_team && <Tag tone="brand">On the team</Tag>}
          {r.is_private && <Tag>Private account</Tag>}
        </span>
      </header>
      {r.suspended && isOpen && <p className="adm-note is-bad">A suspended account cannot get the badge.</p>}
      {isOpen && !free && <p className="adm-note">@{r.assigned_to!.username} is reviewing this request. An owner can assign it to someone else.</p>}
      {isOpen && missing.length > 0 && <p className="adm-note">This profile is no longer complete. {overrides ? 'As an owner you can still approve it.' : 'Ask the member to complete it before you approve.'}</p>}
      {!r.newest && <p className="adm-note">There is a newer request from this member.</p>}

      <dl className="adm-facts">
        <div><dt>Sent</dt><dd>{formatDate(r.submitted_at)}</dd><dd className="adm-small">{SOURCE_NAME[r.source]}</dd></div>
        <div><dt>Reviewer</dt><dd>{r.assigned_to ? (mine ? 'You' : `@${r.assigned_to.username}`) : 'Nobody yet'}</dd></div>
        <div><dt>Joined SINC</dt><dd>{formatDate(r.account_created_at)}</dd></div>
        <div><dt>{r.decided_at && !isOpen ? 'Decided' : 'Last change'}</dt><dd>{formatDate(r.decided_at && !isOpen ? r.decided_at : r.updated_at)}</dd></div>
      </dl>

      {r.question && <section><h3>Waiting for an answer to</h3><p className="adm-body">{r.question}</p></section>}
      {r.info_text && <section className="adm-content"><h3>Their answer</h3><p className="adm-body">{r.info_text}</p><p className="adm-small">{formatDateTime(r.info_sent_at!)}. Check links before you open them.</p></section>}

      <section>
        <h3>Required for the badge, {r.completion}% complete</h3>
        <ul className="adm-steps">
          {STEP_NAMES.map((s) => (
            <li key={s.key} className={r.steps[s.key] ? 'is-done' : undefined}>
              {r.steps[s.key] ? <Check size={16} aria-hidden /> : <Circle size={16} aria-hidden />}{s.label}<span className="adm-heard">{r.steps[s.key] ? ', done' : ', missing'}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Profile</h3>
        {r.profile ? (
          <div className="adm-stack">
            {r.profile.headline && <p><strong>{r.profile.headline}</strong>{professionLabel(r.profile.profession_type) && <span className="adm-small"> ({professionLabel(r.profile.profession_type)})</span>}</p>}
            {r.profile.bio && <p className="adm-body">{r.profile.bio}</p>}
            {r.profile.skills.length > 0 && <p><span className="adm-small">Skills</span><br />{r.profile.skills.join(', ')}</p>}
            {r.profile.domains.length > 0 && <p><span className="adm-small">Domains</span><br />{r.profile.domains.map((d) => DOMAINS.find((x) => x.id === d)?.name ?? d).join(', ')}</p>}
            {/* As text: a link should not be opened by accident. */}
            {r.profile.links.length > 0 && <p className="adm-links"><span className="adm-small">Links</span><br />{r.profile.links.map((link) => <span key={link}>{link}</span>)}</p>}
          </div>
        ) : <p className="adm-small">This account is private and its owner has not agreed to a review.</p>}
      </section>

      <section>
        <h3>History</h3>
        <ul className="adm-history">
          {r.events.map((e) => (
            <li key={e.id} className={e.note ? 'has-note' : undefined}>
              <strong>{e.event === 'submitted' && r.source === 'automatic' ? 'Sent by itself when the profile was complete' : EVENT_NAME[e.event]}{e.event === 'assigned' && e.assigned_to ? ` to @${e.assigned_to}` : ''}</strong>
              {e.message && <span>{e.message}</span>}
              {e.note && <span className="adm-internal"><b>Only the team sees this:</b> {e.note}</span>}
              <span className="adm-small">{formatDateTime(e.at)}{e.by ? ` by @${e.by}` : ''}</span>
            </li>
          ))}
        </ul>
      </section>
      {r.earlier.length > 0 && (
        <section>
          <h3>Other requests of this member</h3>
          <ul className="adm-history">
            {r.earlier.map((o) => (
              <li key={o.id}>
                <strong><Link href={other(o.id)} scroll={false}>{REQUEST_STATUS_NAME[o.status]}</Link></strong>
                {o.message && <span>{o.message}</span>}
                <span className="adm-small">Sent {formatDate(o.submitted_at)}{o.decided_at ? `, decided ${formatDate(o.decided_at)}` : ''}{o.decided_by ? ` by @${o.decided_by}` : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="adm-decide" role="group" aria-label="Decide">
        {actions.filter(([, , show]) => show).map(([label, act, , look]) => <button key={label} type="button" className={`sinc-btn ${look}`} disabled={busy} onClick={act}>{label}</button>)}
      </div>

      {decision && (
        <ActionDialog
          open key={decision} onClose={() => setOpened(null)} onDone={refresh}
          title={DECISIONS[decision].title(who)} description={DECISIONS[decision].description} confirm={DECISIONS[decision].confirm} success={DECISIONS[decision].success}
          tone={decision === 'revoke' ? 'danger' : 'default'} call="verification-decide"
          input={(text) => (decision === 'approve' ? { p_id: id, p_decision: decision, p_note: text } : { p_id: id, p_decision: decision, p_message: text, p_note: note })}
          reason={{ label: DECISIONS[decision].label, hint: decision === 'approve' ? 'Only the SINC team can read this.' : MEMBER_READS }}
          after={decision !== 'approve' && (
            <label className="sinc-field">
              <span className="sinc-field-label">Note for the team (optional)</span>
              <textarea className="sinc-textarea" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          )}
        />
      )}
      <ActionDialog open={opened === 'note'} onClose={() => setOpened(null)} onDone={refresh} title="Add a note" confirm="Save note" success="Note saved"
        call="verification-note" input={(p_note) => ({ p_id: id, p_note })} reason={{ label: 'Note', hint: 'Only the SINC team can read this. It cannot be changed later.' }} />
      {opened === 'assign' && <AssignDialog id={id} who={who} person={r.person.id} current={r.assigned_to?.id ?? ''} onClose={() => setOpened(null)} onDone={refresh} />}
    </article>
  );
}

function AssignDialog({ id, who, person, current, onClose, onDone }: { id: string; who: string; person: string; current: string; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState(current);
  const team = useQuery({ queryKey: adminKey('verification-team'), queryFn: () => adminCall<Reviewer[]>('verification-team', {}) });
  return (
    <ActionDialog open onClose={onClose} onDone={onDone} title={`Who reviews ${who}?`} description="They see it under Assigned to me and as new." confirm="Assign" success={to ? 'Assigned' : 'Back in the queue'}
      call="verification-assign" input={() => ({ p_id: id, p_user_id: to || null })} ready={team.isSuccess && to !== current}>
      {team.isError ? <LoadError error={team.error} onRetry={() => team.refetch()} /> : (
        <SelectField label="Reviewer" value={to} onChange={setTo}>
          <option value="">Nobody, back in the queue</option>
          {team.data?.filter((t) => t.person.id !== person).map((t) => <option key={t.person.id} value={t.person.id}>@{t.person.username} ({ROLE_NAME[t.role]}, {t.waiting} waiting)</option>)}
        </SelectField>
      )}
    </ActionDialog>
  );
}
