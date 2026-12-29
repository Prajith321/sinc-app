'use client';

import React, { useState } from 'react';
import { REPORT_REASONS, type ReportReason, type ReportTargetType } from '@sinc/shared';
import { useAdmin } from './context';
import type { Person } from './types';
import { ActionDialog, SelectField } from './ui';
import { TYPE_NAME } from './words';

export type Measure = 'no_violation' | 'remove_content' | 'warn_member' | 'suspend_member' | 'ban_member' | 'delete_account' | 'ask_owner' | 'pass_to_moderator' | 'lift_suspension' | 'send_password_reset' | 'send_confirmation' | 'verify_member' | 'decline_verification' | 'remove_verification';

/** The report a decision belongs to. Without one, the measure is taken from the member's page. */
export interface ReportRef {
  type: ReportTargetType;
  id: string;
  /** Whether the reported item still exists and can be removed. */
  removable: boolean;
}

const SEEN = { label: 'Reason', hint: 'The member reads this. Do not say who reported it.' };
const INTERNAL = { label: 'Note', hint: 'Only the SINC team can read this.' };
const removed = (type: ReportTargetType) => (type === 'profile' ? 'photo, bio and links' : TYPE_NAME[type].toLowerCase());

export function MeasureDialog({ measure, person, report, onClose, onDone }: { measure: Measure | null; person: Person | null; report?: ReportRef; onClose: () => void; onDone: () => void }) {
  return measure ? <OpenMeasureDialog key={measure} measure={measure} person={person} report={report} onClose={onClose} onDone={onDone} /> : null;
}

function OpenMeasureDialog({ measure, person, report, onClose, onDone }: { measure: Measure; person: Person | null; report?: ReportRef; onClose: () => void; onDone: () => void }) {
  const { me } = useAdmin();
  const [days, setDays] = useState('7');
  const [remove, setRemove] = useState(Boolean(report?.removable));
  const [about, setAbout] = useState<ReportReason>('other');
  const who = person ? `@${person.username}` : 'this member';
  const shared = { open: true, onClose, onDone };

  if (measure === 'lift_suspension') {
    return (
      <ActionDialog {...shared} title={`Lift the suspension of ${who}`} description="They can post, comment and send messages again at once." confirm="Lift suspension"
        call="lift-suspension" input={(p_reason) => ({ p_user_id: person!.id, p_reason })} reason={INTERNAL} success="Suspension lifted" />
    );
  }
  if (measure === 'verify_member' || measure === 'decline_verification' || measure === 'remove_verification') {
    const give = measure === 'verify_member';
    const decline = measure === 'decline_verification';
    return (
      <ActionDialog {...shared} title={give ? `Give ${who} the verified badge` : decline ? `Decline the badge for ${who}` : `Remove the verified badge of ${who}`}
        description={give ? 'Everyone sees the badge on their profile. They are told.' : decline ? 'They are told why and can ask again later.' : 'It disappears at once. They are told why and can ask again later.'}
        confirm={give ? 'Give the badge' : decline ? 'Decline' : 'Remove the badge'} tone={measure === 'remove_verification' ? 'danger' : 'default'}
        call="set-verified" input={(p_reason) => ({ p_user_id: person!.id, p_verified: give, p_reason })}
        reason={give ? { label: 'How you checked', hint: INTERNAL.hint } : { label: 'Reason', hint: 'The member reads this.' }} success={give ? 'Badge given' : decline ? 'Request declined' : 'Badge removed'} />
    );
  }
  if (measure === 'send_password_reset' || measure === 'send_confirmation') {
    const reset = measure === 'send_password_reset';
    return (
      <ActionDialog {...shared} title={reset ? `Send ${who} a password reset email` : `Send ${who} a new confirmation email`}
        description={`It goes to the email address of their account. ${reset ? 'Only they can open the link and choose a new password.' : 'Only they can open the link and confirm the address.'}`}
        confirm="Send email" call="send-email" input={(p_reason) => ({ p_user_id: person!.id, p_kind: measure, p_reason })} reason={INTERNAL} success="Email sent" />
    );
  }
  if (measure === 'pass_to_moderator' || (measure === 'ask_owner' && !report)) {
    const pass = measure === 'pass_to_moderator';
    return (
      <ActionDialog {...shared} title={pass ? `Pass ${who} to a moderator` : `Ask an owner about ${who}`}
        description={pass ? 'It appears in the moderators\' list with your name and note. You see here when it is decided.' : 'It appears in the owner\'s list with your name and note.'} confirm={pass ? 'Pass on' : 'Ask an owner'}
        call="raise-report" input={(p_note) => ({ p_user_id: person!.id, p_reason: about, p_note })} reason={INTERNAL} success={pass ? 'Passed to the moderators' : 'Sent to the owners'}>
        <SelectField label="What it is about" value={about} onChange={(v) => setAbout(v as ReportReason)}>
          {REPORT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </SelectField>
      </ActionDialog>
    );
  }

  const item = report ? removed(report.type) : '';
  const dayName = `${days} ${days === '1' ? 'day' : 'days'}`;
  const text = {
    no_violation: { title: 'No violation', description: 'Closes every report about this item. The member is not told.', confirm: 'Close as no violation', success: 'Closed as no violation', reason: INTERNAL },
    ask_owner: { title: 'Ask an owner', description: 'Moves this to the owner\'s list with your name and note.', confirm: 'Ask an owner', success: 'Sent to the owners', reason: INTERNAL },
    remove_content: { title: `Remove this ${item}`, description: `It disappears for everyone and ${who} is told why. Its files are deleted for good; the text is kept for 90 days.`, confirm: 'Remove', success: 'Removed', reason: SEEN },
    warn_member: { title: `Warn ${who}`, description: 'They see the warning when they next open SINC and have to confirm it.', confirm: 'Send warning', success: 'Warning sent', reason: SEEN },
    suspend_member: { title: `Suspend ${who}`, description: 'It starts at once. They can still read, report and block, but not post, react or send messages. It ends by itself.', confirm: `Suspend for ${dayName}`, success: `Suspended for ${dayName}`, reason: SEEN },
    ban_member: { title: `Suspend ${who} permanently`, description: 'It starts at once, has no end date, and they can no longer log in. Only an owner can lift it.', confirm: 'Suspend permanently', success: 'Suspended permanently', reason: SEEN },
    delete_account: { title: `Delete the account of ${who}`, description: 'Deletes the profile, posts, messages and files for good. This cannot be undone.', confirm: 'Delete account', success: 'Account deleted', reason: { ...INTERNAL, label: 'Reason' } },
  }[measure];
  const strong = measure === 'ban_member' || measure === 'delete_account';
  const canAlsoRemove = Boolean(report?.removable) && ['warn_member', 'suspend_member', 'ban_member'].includes(measure);
  const p_days = measure === 'suspend_member' ? Number(days) : null;
  const fields = (
    <>
      {measure === 'suspend_member' && (
        <SelectField label="For how long" value={days} onChange={setDays}>
          {[1, 3, 7, 14, 30, ...(me.role === 'owner' ? [90, 180, 365] : [])].map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : `${d} days`}</option>)}
        </SelectField>
      )}
      {canAlsoRemove && (
        <label className="adm-check"><input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} /> Also remove the {item}</label>
      )}
    </>
  );
  const look = { ...shared, ...text, tone: strong || measure === 'remove_content' ? ('danger' as const) : ('default' as const), typeToConfirm: strong && person ? person.username : undefined };

  if (report) {
    return (
      <ActionDialog {...look} call="decide-report"
        input={(p_reason) => ({ p_type: report.type, p_id: report.id, p_decision: measure, p_reason, p_remove: canAlsoRemove && remove, p_days })}>
        {fields}
      </ActionDialog>
    );
  }
  return (
    <ActionDialog {...look} call="act-on-member"
      input={(p_reason) => ({ p_user_id: person!.id, p_measure: measure as 'warn_member' | 'suspend_member' | 'ban_member' | 'delete_account', p_reason, p_days })}>
      {fields}
    </ActionDialog>
  );
}
