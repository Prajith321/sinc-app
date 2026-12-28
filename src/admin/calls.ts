import { z } from 'zod';
import { REPORT_REASONS, REPORT_TARGET_TYPES, type ReportReason } from '@sinc/shared';

/**
 * Every admin request the website accepts: the database function it runs and the input it takes.
 * Who may use it is not written here; the database decides (admin_private.permissions).
 */
export interface AdminCallDefinition {
  fn: string;
  input: z.ZodType;
  /** False only for the two calls that lead up to the authenticator code. */
  needsCode?: boolean;
}

const id = z.uuid('This request is not valid');
const reason = z.string().trim().min(5, 'Write a reason of at least 5 characters').max(1000, 'Keep the reason under 1000 characters');
const role = z.enum(['owner', 'moderator', 'support', 'verification_team'], 'Choose a role');
const username = z.string().trim().min(1, 'Enter a username').max(60);
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const contentType = z.enum(REPORT_TARGET_TYPES, 'This request is not valid');
const days = z.number().int().min(1, 'Choose at least 1 day').max(365, 'Choose at most 365 days').nullish();
const measure = z.enum(['warn_member', 'suspend_member', 'ban_member', 'delete_account'], 'Choose what to do');
const wordCategory = z.enum(['spam', 'scam', 'sexual', 'hate', 'violence', 'other'], 'Choose a category');
const optionalDate = z.iso.datetime({ offset: true }).nullish();
const zone = z.string().regex(/^[\w+/-]{1,60}$/, 'This request is not valid').optional();
/** Lists of requests for the verified badge; "to:username" is what one reviewer has to do. */
export const VERIFICATION_LISTS = ['open', 'mine', 'unassigned', 'pending', 'in_review', 'needs_info', 'approved', 'declined', 'revoked', 'all'] as const;

export const ADMIN_CALLS = {
  session: { fn: 'admin_session', input: z.object({}), needsCode: false },
  'confirm-authenticator': { fn: 'admin_confirm_authenticator', input: z.object({}), needsCode: false },

  team: { fn: 'admin_team', input: z.object({}) },
  invite: { fn: 'admin_invite', input: z.object({ p_username: username, p_role: role }) },
  'change-role': { fn: 'admin_change_role', input: z.object({ p_user_id: id, p_role: role, p_reason: reason }) },
  'remove-team-member': { fn: 'admin_remove_team_member', input: z.object({ p_user_id: id, p_reason: reason }) },
  'reset-authenticator': { fn: 'admin_reset_authenticator', input: z.object({ p_user_id: id, p_reason: reason }) },

  dashboard: { fn: 'admin_dashboard', input: z.object({ p_zone: zone }) },
  members: { fn: 'admin_members', input: z.object({ p_search: optionalText(120), p_before: optionalDate, p_before_id: id.nullish() }) },
  member: { fn: 'admin_member', input: z.object({ p_user_id: id }) },
  'send-email': { fn: 'admin_send_email', input: z.object({ p_user_id: id, p_kind: z.enum(['send_password_reset', 'send_confirmation'], 'Choose which email to send'), p_reason: reason }) },

  reports: { fn: 'admin_reports', input: z.object({ p_tab: z.enum(['waiting', 'owner', 'completed']), p_before: optionalDate, p_before_id: id.nullish() }) },
  report: { fn: 'admin_report', input: z.object({ p_type: contentType, p_id: id }) },
  'open-file': { fn: 'admin_open_file', input: z.object({ p_type: contentType, p_id: id, p_n: z.number().int().min(0).max(100) }) },
  'decide-report': {
    fn: 'admin_decide_report',
    input: z.object({
      p_type: contentType,
      p_id: id,
      p_decision: z.enum(['no_violation', 'ask_owner', 'remove_content', ...measure.options], 'Choose what to do'),
      p_reason: reason,
      p_remove: z.boolean().default(false),
      p_days: days,
    }),
  },
  'act-on-member': { fn: 'admin_act_on_member', input: z.object({ p_user_id: id, p_measure: measure, p_reason: reason, p_days: days }) },
  'set-verified': { fn: 'admin_set_verified', input: z.object({ p_user_id: id, p_verified: z.boolean(), p_reason: reason }) },
  'lift-suspension': { fn: 'admin_lift_suspension', input: z.object({ p_user_id: id, p_reason: reason }) },
  'raise-report': {
    fn: 'admin_raise_report',
    input: z.object({ p_user_id: id, p_reason: z.enum(REPORT_REASONS.map((r) => r.value) as [ReportReason, ...ReportReason[]], 'Choose what it is about'), p_note: reason }),
  },
  'passed-reports': { fn: 'admin_passed_reports', input: z.object({}) },

  'verification-figures': { fn: 'admin_verification_figures', input: z.object({ p_zone: zone }) },
  'verification-requests': {
    fn: 'admin_verification_requests',
    input: z.object({
      p_filter: z.enum(VERIFICATION_LISTS).or(z.string().regex(/^to:[\w.]{1,60}$/, 'This request is not valid')),
      p_search: optionalText(80),
      p_sort: z.enum(['oldest', 'newest', 'status', 'assigned', 'decided']),
      p_page: z.number().int().min(1).max(10_000),
    }),
  },
  'verification-request': { fn: 'admin_verification_request', input: z.object({ p_id: id }) },
  'verification-decide': {
    fn: 'admin_verification_decide',
    input: z.object({ p_id: id, p_decision: z.enum(['start', 'ask_info', 'approve', 'decline', 'revoke'], 'Choose what to do'), p_message: optionalText(1000), p_note: optionalText(1000) }),
  },
  'verification-assign': { fn: 'admin_verification_assign', input: z.object({ p_id: id, p_user_id: id.nullable() }) },
  'verification-note': { fn: 'admin_verification_note', input: z.object({ p_id: id, p_note: reason }) },
  'verification-mode': { fn: 'admin_verification_mode', input: z.object({ p_mode: z.enum(['manual', 'automatic', 'both'], 'Choose how requests are sent') }) },
  'verification-team': { fn: 'admin_verification_team', input: z.object({}) },
  'verification-news': { fn: 'admin_verification_news', input: z.object({ p_seen: z.boolean() }) },

  words: { fn: 'admin_words', input: z.object({ p_search: optionalText(80), p_category: wordCategory.nullish() }) },
  'add-word': { fn: 'admin_add_word', input: z.object({ p_term: z.string().trim().min(2, 'Write at least 2 characters').max(80, 'Write at most 80 characters'), p_category: wordCategory }) },
  'remove-word': { fn: 'admin_remove_word', input: z.object({ p_term: z.string().min(1).max(80) }) },

  activity: {
    fn: 'admin_activity',
    input: z.object({
      p_actor: optionalText(60),
      p_action: optionalText(60),
      p_member: optionalText(60),
      p_from: optionalDate,
      p_to: optionalDate,
      p_result: z.enum(['done', 'started', 'failed', 'refused']).nullish(),
      p_before: optionalDate,
      p_before_id: id.nullish(),
    }),
  },
  'open-operations': { fn: 'admin_open_operations', input: z.object({}) },
  'run-operation': { fn: 'admin_claim_operation', input: z.object({ p_id: id }) },
} satisfies Record<string, AdminCallDefinition>;

export type AdminCallName = keyof typeof ADMIN_CALLS;
export type AdminCallInput<N extends AdminCallName> = z.input<(typeof ADMIN_CALLS)[N]['input']>;
