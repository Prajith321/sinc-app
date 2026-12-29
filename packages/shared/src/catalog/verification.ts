import type { SupabaseClient } from '@supabase/supabase-js';
import { batchLoader } from '../batch';
import type { Database } from '../types/database';
import type { CompletionSection } from '../validation/profile';

/** A member's own verification, as public.my_verification() tells it. The database decides every step. */
export type VerificationStatus = 'not_eligible' | 'eligible' | 'pending' | 'in_review' | 'needs_info' | 'approved' | 'declined' | 'revoked';
export interface MyVerification {
  status: VerificationStatus;
  verified: boolean;
  /** Percent of the required steps. */
  completion: number;
  steps: Partial<Record<CompletionSection, boolean>>;
  can_ask: boolean;
  /** After a decline or a removal: when asking again is possible. */
  can_ask_from: string | null;
  /** How requests are sent on SINC: only by hand, by themselves, or as each member chooses. */
  mode: 'manual' | 'automatic' | 'both';
  /** The request is sent by itself once the profile is complete: the member's own choice, or what SINC does without one. */
  automatic: boolean;
  request: { submitted_at: string; source: 'manual' | 'automatic'; updated_at: string; info_text: string | null; info_sent_at: string | null } | null;
  decided_at: string | null;
  /** The question of the team, or why the badge was declined or removed. */
  message: string | null;
}

type Client = SupabaseClient<Database> | SupabaseClient;
async function call(supabase: Client, name: string, input?: Record<string, unknown>): Promise<MyVerification> {
  const { data, error } = await (supabase as SupabaseClient).rpc(name, input);
  if (error) throw error;
  return data as MyVerification;
}
export const fetchMyVerification = (supabase: Client) => call(supabase, 'my_verification');
/** `consent`: the member agreed that the SINC team reviews their profile. */
export const requestVerification = (supabase: Client, consent: boolean) => call(supabase, 'request_verification', { p_consent: consent });
export const answerVerification = (supabase: Client, text: string) => call(supabase, 'answer_verification', { p_text: text });
export const setVerificationPreference = (supabase: Client, automatic: boolean) => call(supabase, 'set_verification_preference', { p_automatic: automatic });

export const VERIFICATION_ANSWER_MAX = 2000;
export const VERIFIED_LABEL = 'Verified member';
export const VERIFICATION_MEANING = 'The badge means the SINC team looked at a profile and believes it belongs to the person it describes.';
export const VERIFICATION_REVIEWED = 'The SINC team reviews your name, photo, headline, bio, profession, skills, domains and links, even if your profile is private. They see that you filled in a location, not where it is.';
export const VERIFICATION_CONSENT = 'I agree that the SINC team reviews my profile';
export const VERIFICATION_AUTOMATIC = 'Send my request when my profile is complete';
export const VERIFICATION_AUTOMATIC_HINT = 'It is sent once. If you switch this on, you agree to the review.';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** What the member reads about where they stand. */
export function verificationTexts(v: MyVerification): { title: string; body: string } {
  const again = v.can_ask_from && new Date(v.can_ask_from) > new Date() ? ` You can ask again from ${day(v.can_ask_from)}.` : '';
  switch (v.status) {
    case 'approved':
      return { title: 'You are verified', body: `Everyone sees the badge next to your name.${v.decided_at ? ` You have it since ${day(v.decided_at)}.` : ''}` };
    case 'pending':
      return { title: 'Your request was sent', body: `${v.request ? `Sent on ${day(v.request.submitted_at)}${v.request.source === 'automatic' ? ', when your profile was complete' : ''}. ` : ''}The SINC team will look at your profile. A complete profile is no promise that you get the badge.` };
    case 'in_review':
      return { title: 'The SINC team is reviewing your profile', body: `${v.request ? `Sent on ${day(v.request.submitted_at)}. ` : ''}You will be told what they decide.` };
    case 'needs_info':
      return { title: 'The SINC team has a question', body: 'Your request waits until you answer.' };
    case 'declined':
      return { title: 'Your request was declined', body: `Decided${v.decided_at ? ` on ${day(v.decided_at)}` : ''}.${again}` };
    case 'revoked':
      return { title: 'Your badge was removed', body: `Removed${v.decided_at ? ` on ${day(v.decided_at)}` : ''}.${again}` };
    case 'eligible':
      return { title: 'You can ask for the verified badge', body: VERIFICATION_MEANING };
    default:
      return { title: 'Complete your profile for the verified badge', body: VERIFICATION_MEANING };
  }
}

/** Says who has the badge: `true` for a member id that has it. Everyone on a screen is asked for in one request. */
export function verifiedLoader(supabase: Client): (id: string) => Promise<boolean> {
  const load = batchLoader(async (ids) => {
    const found = new Map<string, true>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await (supabase as SupabaseClient).from('profiles').select('id').in('id', ids.slice(i, i + 100)).eq('is_verified', true);
      if (error) throw error;
      for (const row of data) found.set(row.id, true);
    }
    return found;
  });
  return async (id) => (await load(id)) ?? false;
}
/** How long a screen believes what it was told about a badge. */
export const VERIFIED_STALE_MS = 60_000;
