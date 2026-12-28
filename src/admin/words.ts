import { REPORT_REASONS, type ReportReason, type ReportTargetType } from '@sinc/shared';
import type { ReportState, Role, WordCategory } from './types';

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
  no_violation: 'Found no violation',
  remove_content: 'Removed content',
  warn_member: 'Warned',
  suspend_member: 'Suspended',
  lift_suspension: 'Lifted a suspension',
  ban_member: 'Suspended permanently',
  ask_owner: 'Asked an owner',
  pass_to_moderator: 'Passed to a moderator',
  verify_member: 'Gave the verified badge',
  decline_verification: 'Declined the verified badge',
  remove_verification: 'Removed the verified badge',
  decide_verification: 'Decide about the verified badge',
  open_attachment: 'Opened a private attachment',
  add_word: 'Added a blocked word',
  remove_word: 'Removed a blocked word',
  delete_files: 'Deleted the files',
  block_login: 'Blocked the login',
  unblock_login: 'Unblocked the login',
  delete_account: 'Deleted an account',
  send_password_reset: 'Sent a password reset email',
  send_confirmation: 'Sent a confirmation email',
};
/** The same server work while it is still to be done. */
export const WORK_NAME: Record<string, string> = {
  reset_authenticator: 'Reset the authenticator',
  delete_files: 'Delete the files',
  block_login: 'Block the login',
  unblock_login: 'Unblock the login',
  delete_account: 'Delete the account',
  send_password_reset: 'Send the password reset email',
  send_confirmation: 'Send the confirmation email',
};
export const actionName = (action: string) => ACTION_NAME[action] ?? action.replaceAll('_', ' ');

export const TYPE_NAME: Record<ReportTargetType, string> = { post: 'Post', comment: 'Comment', profile: 'Profile', message: 'Private message', domain_message: 'Channel message', update: 'Story' };
export const REASON_NAME = Object.fromEntries(REPORT_REASONS.map((r) => [r.value, r.label])) as Record<ReportReason, string>;
export const STATE_NAME: Record<ReportState, string> = { waiting: 'Waiting', owner: 'For the owner', completed: 'Completed' };
export const CATEGORY_NAME: Record<WordCategory, string> = { spam: 'Spam', scam: 'Scam', sexual: 'Sexual', hate: 'Hate', violence: 'Violence', other: 'Other' };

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
