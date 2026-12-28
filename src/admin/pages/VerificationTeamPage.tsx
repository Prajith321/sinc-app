'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, UserPlus } from 'lucide-react';
import type { MyVerification } from '@sinc/shared';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { useAdmin } from '../context';
import type { Person as TeamPerson, Reviewer } from '../types';
import { ActionDialog, LoadError, Loading, PageHead, Person, Tag } from '../ui';
import { formatDateTime, lasting, ROLE_NAME } from '../words';
import { NoAccess } from './NoAccess';
import { useVerificationFigures } from './VerificationPage';

type Mode = MyVerification['mode'];
const MODES: Record<Mode, [string, string]> = {
  both: ['Each member chooses', 'Members ask themselves. Who wants to can switch on that the request is sent when their profile is complete.'],
  manual: ['Only by hand', 'A request is sent only when a member presses the button.'],
  automatic: ['By itself for complete profiles', 'Every public profile is sent once when it becomes complete, unless the member switched this off.'],
};

export function VerificationTeamPage() {
  const { can } = useAdmin();
  const queryClient = useQueryClient();
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<TeamPerson | null>(null);
  const [username, setUsername] = useState('');
  const [mode, setMode] = useState<Mode | null>(null);
  useAdminTitle('Reviewers');
  const team = useQuery({ queryKey: adminKey('verification-team'), queryFn: () => adminCall<Reviewer[]>('verification-team', {}), enabled: can('view_verification_team'), refetchInterval: 60_000 });
  const figures = useVerificationFigures();
  if (!can('view_verification_team')) return <NoAccess />;
  const refresh = () => void queryClient.invalidateQueries({ queryKey: adminKey(), predicate: (q) => q.queryKey[1] !== 'member-search' });
  const current = figures.data?.mode;

  return (
    <>
      <Link href="/admin/verification" className="adm-back is-shown"><ArrowLeft size={18} aria-hidden /> Verification</Link>
      <PageHead title="Reviewers" intro="Everyone who can decide about the verified badge. Decisions are from the last 30 days.">
        <button type="button" className="sinc-btn sinc-btn-primary" onClick={() => { setUsername(''); setInviting(true); }}><UserPlus size={18} aria-hidden /> Add a reviewer</button>
      </PageHead>
      {team.isPending ? <Loading label="Loading the reviewers" /> : team.isError ? <LoadError error={team.error} onRetry={() => team.refetch()} /> : (
        <ul className="adm-list">
          {team.data.map((t) => (
            <li key={t.person.id} className="adm-row adm-reviewer">
              <div className="adm-spread">
                <Person username={t.person.username} name={t.person.name} avatarUrl={t.person.avatar_url} />
                <Tag tone="brand">{ROLE_NAME[t.role]}</Tag>
              </div>
              <dl className="adm-reviewer-work">
                <div><dt>To do</dt><dd>{t.waiting}</dd></div>
                <div><dt>Waiting for members</dt><dd>{t.needs_info}</dd></div>
                <div><dt>Approved</dt><dd>{t.approved}</dd></div>
                <div><dt>Declined</dt><dd>{t.declined}</dd></div>
                <div><dt>Asked for information</dt><dd>{t.asked}</dd></div>
                <div><dt>Time to a decision</dt><dd>{t.average_seconds === null ? 'None yet' : lasting(t.average_seconds)}</dd></div>
              </dl>
              <div className="adm-spread">
                <p className="adm-small">{t.last_at ? `Last worked on a request ${formatDateTime(t.last_at)}` : 'No work on requests in the last 30 days'}</p>
                <span className="adm-row-actions">
                  {t.waiting + t.needs_info > 0 && <Link className="sinc-btn sinc-btn-ghost" href={`/admin/verification?show=to:${t.person.username}`}>Their requests<span className="adm-heard"> (@{t.person.username})</span></Link>}
                  <Link className="sinc-btn sinc-btn-ghost" href={`/admin/activity?actor=${t.person.username}`}>Activity<span className="adm-heard"> of @{t.person.username}</span></Link>
                  {t.role === 'verification_team' && <button type="button" className="sinc-btn sinc-btn-danger" onClick={() => setRemoving(t.person)}>Remove<span className="adm-heard"> @{t.person.username}</span></button>}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="adm-small adm-under">Invitations that are still open and other roles are under <Link href="/admin/team">Team</Link>.</p>

      <section className="adm-modes">
        <h2>How requests are sent</h2>
        {figures.isPending ? <Loading rows={3} label="Loading the setting" /> : !current ? <LoadError error={figures.error} onRetry={() => figures.refetch()} /> : (
          <ul className="adm-list">
            {(Object.keys(MODES) as Mode[]).map((m) => (
              <li key={m} className="adm-row adm-spread">
                <div><strong>{MODES[m][0]}</strong><p className="adm-small">{MODES[m][1]}</p></div>
                {m === current ? <Tag tone="good">In use</Tag> : <button type="button" className="sinc-btn sinc-btn-secondary" onClick={() => setMode(m)}>Use this<span className="adm-heard">: {MODES[m][0]}</span></button>}
              </li>
            ))}
          </ul>
        )}
        <p className="adm-small adm-under">A complete profile never gives the badge. Someone on the team decides about every request.</p>
      </section>

      <ActionDialog open={inviting} onClose={() => setInviting(false)} onDone={refresh} title="Add a reviewer"
        description="They need a SINC account. The invitation shows in SINC and ends after 7 days. They see only the verification requests, nothing else of this area."
        confirm="Send invitation" call="invite" input={() => ({ p_username: username, p_role: 'verification_team' })} ready={username.trim().length > 0} success="Invitation sent">
        <label className="sinc-field">
          <span className="sinc-field-label">SINC username</span>
          <input data-autofocus className="sinc-input" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={60} placeholder="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
      </ActionDialog>
      <ActionDialog open={removing !== null} onClose={() => setRemoving(null)} onDone={refresh} title={`Remove @${removing?.username} from the team`}
        description="They lose access at once, and their open requests go back to the queue. Their decisions and their SINC account stay."
        confirm="Remove from team" tone="danger" call="remove-team-member" input={(p_reason) => ({ p_user_id: removing!.id, p_reason })} reason={{ label: 'Reason' }} success="Removed from the team" />
      <ActionDialog open={mode !== null} onClose={() => setMode(null)} onDone={refresh} title="Change how requests are sent" description={mode ? `${MODES[mode][0]}. ${MODES[mode][1]}` : ''}
        confirm="Change" call="verification-mode" input={() => ({ p_mode: mode! })} success="Changed" />
    </>
  );
}
