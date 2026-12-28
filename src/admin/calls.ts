import { z } from 'zod';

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
const role = z.enum(['owner', 'moderator', 'support'], 'Choose a role');
const username = z.string().trim().min(1, 'Enter a username').max(60);
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optionalDate = z.iso.datetime({ offset: true }).nullish();

export const ADMIN_CALLS = {
  session: { fn: 'admin_session', input: z.object({}), needsCode: false },
  'confirm-authenticator': { fn: 'admin_confirm_authenticator', input: z.object({}), needsCode: false },

  team: { fn: 'admin_team', input: z.object({}) },
  invite: { fn: 'admin_invite', input: z.object({ p_username: username, p_role: role }) },
  'change-role': { fn: 'admin_change_role', input: z.object({ p_user_id: id, p_role: role, p_reason: reason }) },
  'remove-team-member': { fn: 'admin_remove_team_member', input: z.object({ p_user_id: id, p_reason: reason }) },
  'reset-authenticator': { fn: 'admin_reset_authenticator', input: z.object({ p_user_id: id, p_reason: reason }) },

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
