import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

interface Work {
  kind: string;
  target_id: string;
  details: Record<string, unknown>;
}

/** Errors end up in the activity log, so they carry a code and never a member's data. */
function check(step: string, error: { code?: string; status?: number | string } | null): void {
  if (error) throw new Error(`${step}: ${error.code ?? error.status ?? 'failed'}`);
}

/** Each kind can safely run again after it stopped half way. */
export async function performOperation(service: SupabaseClient, work: Work): Promise<void> {
  switch (work.kind) {
    case 'reset_authenticator': {
      const { data, error } = await service.auth.admin.mfa.listFactors({ userId: work.target_id });
      check('list authenticators', error);
      for (const factor of data?.factors ?? []) {
        check('remove authenticator', (await service.auth.admin.mfa.deleteFactor({ id: factor.id, userId: work.target_id })).error);
      }
      return;
    }
    default:
      throw new Error('unknown kind of work');
  }
}
