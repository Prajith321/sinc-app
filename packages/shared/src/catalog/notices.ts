import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { REPORT_TARGET_LABEL, type ReportTargetType } from './reports';

/** Where members write about a decision of the SINC team. */
export const TEAM_CONTACT_EMAIL = 'contact@sincommunity.in';

export interface MemberNotice {
  id: string;
  kind: 'warning' | 'content_removed' | 'team';
  message: string;
  content_type: ReportTargetType | null;
}
export interface MemberSuspension {
  reason: string;
  /** Null for a permanent suspension. */
  ends_at: string | null;
  created_at: string;
}
export interface MemberStanding {
  suspension: MemberSuspension | null;
  /** Not confirmed yet, oldest first. */
  notices: MemberNotice[];
}

/** What the SINC team wants the signed-in member to know when they open SINC. Never says who reported something. */
export async function fetchMemberStanding(supabase: SupabaseClient<Database> | SupabaseClient): Promise<MemberStanding> {
  const client = supabase as SupabaseClient;
  const [suspension, notices] = await Promise.all([client.rpc('my_suspension').maybeSingle(), client.rpc('my_notices')]);
  if (suspension.error) throw suspension.error;
  if (notices.error) throw notices.error;
  return { suspension: suspension.data as MemberSuspension | null, notices: notices.data as MemberNotice[] };
}

export async function confirmNotice(supabase: SupabaseClient<Database> | SupabaseClient, id: string): Promise<void> {
  const { error } = await (supabase as SupabaseClient).rpc('confirm_notice', { p_id: id });
  if (error) throw error;
}

export function noticeTexts(notice: MemberNotice): { title: string; intro: string } {
  if (notice.kind === 'team') return { title: 'From the SINC team', intro: '' };
  if (notice.kind === 'warning') return { title: 'A warning from the SINC team', intro: 'Something you did on SINC is against our community rules. If it happens again, your account can be suspended.' };
  if (notice.content_type === 'profile') return { title: 'We changed your profile', intro: 'Your photo, bio and links were removed because they are against our community rules.' };
  const what = notice.content_type ? REPORT_TARGET_LABEL[notice.content_type] : 'content';
  return { title: `We removed your ${what}`, intro: 'It is against our community rules, so nobody can see it any more.' };
}

export const SUSPENDED_CANNOT = 'You cannot post, comment, react, follow, send messages or change your public profile.';
export const SUSPENDED_CAN = 'You can still read SINC, report and block, change your settings and delete your account.';

export function suspensionEnd(suspension: MemberSuspension): string {
  if (!suspension.ends_at) return 'This suspension is permanent.';
  const end = new Date(suspension.ends_at).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `It ends by itself on ${end}.`;
}
