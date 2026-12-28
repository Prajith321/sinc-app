import type { Role } from './types';

export const ROLE_NAME: Record<Role, string> = { owner: 'Owner', moderator: 'Moderator', support: 'Support' };

/** Log actions and server work, as a person would say them. */
export const ACTION_NAME: Record<string, string> = {
  first_owner: 'Became the first owner',
  accept_invitation: 'Joined the team',
  set_up_authenticator: 'Set up a new authenticator',
  invite_member: 'Invited to the team',
  change_role: 'Changed a role',
  remove_team_member: 'Removed from the team',
  reset_authenticator: 'Reset an authenticator',
};
export const actionName = (action: string) => ACTION_NAME[action] ?? action.replaceAll('_', ' ');

export const RESULT_NAME = { done: 'Done', started: 'Started', failed: 'Failed', refused: 'Refused' } as const;

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
export const formatDate = (iso: string) => date.format(new Date(iso));

export const hoursSince = (iso: string) => (Date.now() - new Date(iso).getTime()) / 3_600_000;
/** "12 min", "5 h", "3 days" */
export function age(iso: string): string {
  const hours = Math.max(0, hoursSince(iso));
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.floor(hours)} h`;
  return `${Math.floor(hours / 24)} days`;
}
