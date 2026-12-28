'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { useAdmin } from '../context';
import { MeasureDialog, type Measure } from '../measures';
import type { Member } from '../types';
import { LoadError, Loading, Person, Tag } from '../ui';
import { formatDate, REASON_NAME, REQUEST_STATUS_NAME, STATE_NAME, TYPE_NAME } from '../words';
import { NoAccess } from './NoAccess';
import { History, SuspensionNote } from './ReportDetail';

export function MemberPage({ userId }: { userId: string }) {
  const { me, can } = useAdmin();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [measure, setMeasure] = useState<Measure | null>(null);
  useAdminTitle('Member');
  const member = useQuery({ queryKey: adminKey('member', userId), queryFn: () => adminCall<Member>('member', { p_user_id: userId }), enabled: can('view_member') });
  if (!can('view_member')) return <NoAccess />;
  const back = <Link href="/admin/members" className="adm-back is-shown"><ArrowLeft size={18} aria-hidden /> Members</Link>;
  if (member.isPending) return <>{back}<Loading rows={6} label="Loading the member" /></>;
  if (member.isError) return <>{back}<LoadError error={member.error} onRetry={() => member.refetch()} /></>;

  const m = member.data;
  const open = !m.person.on_team;
  const s = m.suspension;
  const decides = can('give_badge') && m.person.username !== me.username;
  const mayLift = Boolean(s) && open && can('lift_suspension') && (me.role === 'owner' || (!s!.by_owner && s!.ends_at !== null));
  const groups: { title: string; items: [Measure, string, boolean][] }[] = [
    { title: 'Help', items: [
      ['send_password_reset', 'Send password reset email', open && m.email_confirmed && can('send_password_reset')],
      ['send_confirmation', 'Send confirmation email', open && !m.email_confirmed && can('send_confirmation')],
    ] },
    { title: 'Verified badge', items: [
      ['verify_member', 'Give the badge', decides && !m.is_verified],
      ['decline_verification', 'Decline the request', decides && !m.is_verified && Boolean(m.verification_requested_at)],
      ['remove_verification', 'Remove the badge', decides && m.is_verified],
    ] },
    { title: 'Moderate', items: [
      ['lift_suspension', 'Lift suspension', mayLift],
      ['warn_member', 'Warn', open && can('warn_member')],
      ['suspend_member', s ? 'Change suspension' : 'Suspend', open && can('suspend_member') && (!s || mayLift)],
      ['pass_to_moderator', 'Pass to a moderator', can('pass_to_moderator')],
      ['ask_owner', 'Ask an owner', me.role !== 'owner' && can('ask_owner')],
      ['ban_member', 'Suspend permanently', open && can('ban_member') && (!s || s.ends_at !== null)],
      ['delete_account', 'Delete account', open && can('delete_account')],
    ] },
  ];

  return (
    <>
      {back}
      <header className="adm-member-head">
        <Person username={m.person.username} name={m.person.name} avatarUrl={m.person.avatar_url} />
        <span className="adm-row-tags">
          {s && <Tag tone="bad">{s.ends_at ? 'Suspended' : 'Suspended permanently'}</Tag>}
          {m.person.on_team && <Tag tone="brand">On the team</Tag>}
          {m.is_verified && <Tag tone="good">Verified</Tag>}
          {m.verification_requested_at && !(m.verification_request && can('view_verification')) && <Tag tone="warn">Asked for the badge</Tag>}
          {m.verification_request && can('view_verification') && <Link className="adm-small" href={`/admin/verification?item=${m.verification_request.id}`}>Badge request: {REQUEST_STATUS_NAME[m.verification_request.status].toLowerCase()}</Link>}
          {m.is_private && <Tag>Private account</Tag>}
        </span>
      </header>
      {m.person.on_team && <p className="adm-note">This person is on the SINC team. {me.role === 'owner' ? 'To act against them, remove them from the team first.' : 'Only an owner can act here.'}</p>}

      <div className="adm-member">
        <div className="adm-member-main">
          {s && <SuspensionNote suspension={s} />}
          <dl className="adm-facts">
            <div><dt>Joined</dt><dd>{formatDate(m.created_at)}</dd></div>
            {m.email && <div><dt>Email</dt><dd>{m.email}</dd></div>}
            <div><dt>Email address</dt><dd>{m.email_confirmed ? 'Confirmed' : 'Not confirmed'}</dd></div>
            <div><dt>Warnings</dt><dd>{m.warnings}</dd></div>
            <div><dt>Suspensions</dt><dd>{m.suspensions}</dd></div>
            {m.profile?.role && <div><dt>Headline</dt><dd>{m.profile.role}</dd></div>}
          </dl>
          {m.profile && (m.profile.bio || m.profile.links.length > 0) && (
            <section>
              <h2>Profile</h2>
              {m.profile.bio && <p className="adm-body">{m.profile.bio}</p>}
              {/* As text: a link from a reported member should not be opened by accident. */}
              {m.profile.links.map((link) => <p key={link} className="adm-small">{link}</p>)}
            </section>
          )}
          {m.reports && (
            <section>
              <h2>Reports about them</h2>
              {m.reports.length === 0 ? <p className="adm-small">Nobody has reported them.</p> : (
                <ul className="adm-list">
                  {m.reports.map((r) => (
                    <li key={`${r.target_type}.${r.target_id}`}>
                      <Link className="adm-row adm-member-report" href={`/admin/reports?tab=${r.state}&item=${r.target_type}.${r.target_id}`}>
                        <strong>{TYPE_NAME[r.target_type]}</strong>
                        <span className="adm-small">{r.reasons.map((reason) => REASON_NAME[reason]).join(', ')}{r.reports > 1 ? `, ${r.reports} reports` : ''}, {formatDate(r.at)}</span>
                        <Tag tone={r.state === 'completed' ? 'good' : r.state === 'owner' ? 'brand' : 'neutral'}>{STATE_NAME[r.state]}</Tag>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {m.history && <section><h2>What the team did</h2><History entries={m.history} /></section>}
        </div>
        <aside className="adm-member-actions" aria-label="Actions">
          {groups.map(({ title, items }) => {
            const shown = items.filter(([, , show]) => show);
            return shown.length > 0 && (
              <div key={title} role="group" aria-label={title}>
                <h3>{title}</h3>
                {shown.map(([kind, label]) => (
                  <button key={kind} type="button" className={`sinc-btn ${kind === 'ban_member' || kind === 'delete_account' ? 'sinc-btn-danger' : 'sinc-btn-secondary'}`} onClick={() => setMeasure(kind)}>{label}</button>
                ))}
              </div>
            );
          })}
        </aside>
      </div>
      <MeasureDialog
        measure={measure} person={m.person} onClose={() => setMeasure(null)}
        onDone={() => {
          if (measure === 'delete_account') router.replace('/admin/members');
          void queryClient.invalidateQueries({ queryKey: adminKey(), predicate: (q) => !['session', 'member-search'].includes(String(q.queryKey[1])) });
        }}
      />
    </>
  );
}
