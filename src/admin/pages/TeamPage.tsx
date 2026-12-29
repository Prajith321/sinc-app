'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, ShieldOff, UserPlus } from 'lucide-react';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { useAdmin } from '../context';
import type { Role, TeamMember } from '../types';
import { ActionDialog, LoadError, Loading, PageHead, Person, SelectField, Tag } from '../ui';
import { formatDate, ROLE_NAME } from '../words';
import { NoAccess } from './NoAccess';

const ROLE_HELP: Record<Role, string> = {
  owner: 'Everything, including the team, permanent bans and deleting accounts.',
  moderator: 'Reports, removals, warnings, suspensions up to 30 days and blocked words.',
  support: 'Finds members, sends login emails and passes problems to a moderator.',
  verification_team: 'Only requests for the verified badge: reviews, asks for information, approves and declines.',
};

function RoleField({ value, onChange }: { value: Role; onChange: (role: Role) => void }) {
  return (
    <>
      <SelectField label="Role" value={value} onChange={(v) => onChange(v as Role)}>
        {(Object.keys(ROLE_NAME) as Role[]).map((role) => <option key={role} value={role}>{ROLE_NAME[role]}</option>)}
      </SelectField>
      <p className="adm-hint">{ROLE_HELP[value]}</p>
    </>
  );
}

type Open = { kind: 'invite' } | { kind: 'role' | 'reset' | 'remove'; person: TeamMember } | null;

export function TeamPage() {
  const { me, can } = useAdmin();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<Open>(null);
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<Role>('moderator');
  useAdminTitle('Team');
  const team = useQuery({ queryKey: adminKey('team'), queryFn: () => adminCall<TeamMember[]>('team', {}), enabled: can('view_team') });
  if (!can('view_team')) return <NoAccess />;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: adminKey('team') });
    void queryClient.invalidateQueries({ queryKey: adminKey('activity') });
    void queryClient.invalidateQueries({ queryKey: adminKey('session') });
  };
  const person = open && 'person' in open ? open.person : null;
  const owners = team.data?.filter((t) => t.role === 'owner' && t.status === 'active').length ?? 0;

  return (
    <>
      <PageHead title="Team" intro="People who can work in this area, and what each of them may do.">
        <button type="button" className="sinc-btn sinc-btn-primary" onClick={() => { setUsername(''); setRole('moderator'); setOpen({ kind: 'invite' }); }}>
          <UserPlus size={18} aria-hidden /> Invite
        </button>
      </PageHead>
      {owners === 1 && <p className="adm-note">SINC has one owner. Add a second one, so that someone can help if you lose your phone.</p>}
      {team.isPending ? <Loading label="Loading the team" /> : team.isError ? <LoadError error={team.error} onRetry={() => team.refetch()} /> : (
        <ul className="adm-list">
          {team.data.map((t) => (
            <li key={t.user_id} className="adm-row adm-team-row">
              <Person username={t.username} name={t.name} avatarUrl={t.avatar_url} />
              <div className="adm-row-tags">
                <Tag tone="brand">{ROLE_NAME[t.role]}</Tag>
                {t.status === 'invited' && <Tag tone="warn">Invited, ends {formatDate(t.setup_expires_at!)}</Tag>}
                {t.status === 'expired' && <Tag tone="bad">Set-up time ended</Tag>}
                {t.status === 'active' && (t.authenticator
                  ? <Tag tone="good"><ShieldCheck size={14} aria-hidden /> Authenticator on</Tag>
                  : <Tag tone="warn"><ShieldOff size={14} aria-hidden /> No authenticator yet</Tag>)}
              </div>
              <p className="adm-small">
                {t.accepted_at ? `Joined ${formatDate(t.accepted_at)}` : `Invited ${formatDate(t.created_at)}`}{t.added_by ? ` by @${t.added_by}` : ''}
              </p>
              <div className="adm-row-actions">
                <button type="button" className="sinc-btn sinc-btn-ghost" disabled={t.last_owner} onClick={() => { setRole(t.role); setOpen({ kind: 'role', person: t }); }}>Change role</button>
                {t.status === 'active' && t.user_id !== me.id && (
                  <button type="button" className="sinc-btn sinc-btn-ghost" onClick={() => setOpen({ kind: 'reset', person: t })}>Reset authenticator</button>
                )}
                <button type="button" className="sinc-btn sinc-btn-danger" disabled={t.last_owner} onClick={() => setOpen({ kind: 'remove', person: t })}>Remove</button>
              </div>
              {t.last_owner && <p className="adm-small">The only owner cannot be changed or removed.</p>}
            </li>
          ))}
        </ul>
      )}

      <ActionDialog
        open={open?.kind === 'invite'} onClose={() => setOpen(null)} onDone={refresh}
        title="Invite to the team" description="They need a SINC account. The invitation shows in SINC and ends after 7 days."
        confirm="Send invitation" call="invite" input={() => ({ p_username: username, p_role: role })} ready={username.trim().length > 0} success="Invitation sent"
      >
        <label className="sinc-field">
          <span className="sinc-field-label">SINC username</span>
          <input data-autofocus className="sinc-input" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={60} placeholder="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <RoleField value={role} onChange={setRole} />
      </ActionDialog>
      <ActionDialog
        open={open?.kind === 'role'} onClose={() => setOpen(null)} onDone={refresh}
        title={`Change the role of @${person?.username}`} confirm="Change role" call="change-role"
        input={(reason) => ({ p_user_id: person!.user_id, p_role: role, p_reason: reason })} ready={role !== person?.role}
        reason={{ label: 'Reason' }} success="Role changed"
      >
        <RoleField value={role} onChange={setRole} />
      </ActionDialog>
      <ActionDialog
        open={open?.kind === 'reset'} onClose={() => setOpen(null)} onDone={refresh}
        title={`Reset the authenticator of @${person?.username}`}
        description="Check first that the request really comes from them, for example by calling them. They lose access now and have 7 days to set up a new authenticator. They and the other owners are told."
        confirm="Reset authenticator" tone="danger" call="reset-authenticator" input={(reason) => ({ p_user_id: person!.user_id, p_reason: reason })}
        reason={{ label: 'Reason' }} success="Authenticator reset"
      />
      <ActionDialog
        open={open?.kind === 'remove'} onClose={() => setOpen(null)} onDone={refresh}
        title={`Remove @${person?.username} from the team`} description="They lose access to this area at once. Their SINC account stays."
        confirm="Remove from team" tone="danger" call="remove-team-member" input={(reason) => ({ p_user_id: person!.user_id, p_reason: reason })}
        reason={{ label: 'Reason' }} success="Removed from the team"
      />
    </>
  );
}
