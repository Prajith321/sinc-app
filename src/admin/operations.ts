import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getOAuthRedirectUrl } from '@/lib/authConfig';

interface StoredFile {
  bucket: string;
  path: string;
}
interface Work {
  kind: string;
  target_id: string;
  details: { files?: StoredFile[] };
  /** Whether the member is banned at this moment. */
  banned: boolean;
}

/** Errors end up in the activity log, so they carry a code and never a member's data. */
function check(step: string, error: { code?: string; status?: number | string } | null): void {
  if (error) throw new Error(`${step}: ${error.code ?? error.status ?? 'failed'}`);
}

/** Removing a file that is already gone is not an error, so this can run again. */
async function removeFiles(service: SupabaseClient, files: StoredFile[]): Promise<void> {
  for (const bucket of new Set(files.map((f) => f.bucket))) {
    const paths = files.filter((f) => f.bucket === bucket).map((f) => f.path);
    for (let i = 0; i < paths.length; i += 100) check('remove files', (await service.storage.from(bucket).remove(paths.slice(i, i + 100))).error);
  }
}

/** Each kind can safely run again after it stopped half way. */
export async function performOperation(service: SupabaseClient, work: Work, origin: string): Promise<void> {
  switch (work.kind) {
    case 'reset_authenticator': {
      const { data, error } = await service.auth.admin.mfa.listFactors({ userId: work.target_id });
      check('list authenticators', error);
      for (const factor of data?.factors ?? []) {
        check('remove authenticator', (await service.auth.admin.mfa.deleteFactor({ id: factor.id, userId: work.target_id })).error);
      }
      return;
    }
    case 'delete_files':
      return removeFiles(service, work.details.files ?? []);
    case 'block_login':
    case 'unblock_login': {
      const { error } = await service.auth.admin.updateUserById(work.target_id, { ban_duration: work.banned ? '876000h' : 'none' });
      // The account may have been deleted since.
      if (error?.status !== 404) check('change login', error);
      return;
    }
    // The same steps as the delete-account function that members use themselves.
    case 'delete_account': {
      const { data: blocked, error: blockedError } = await service.rpc('account_deletion_blocked', { p_user_id: work.target_id });
      check('owner check', blockedError);
      if (blocked) throw new Error('last owner');
      const { data: files, error } = await service.rpc('storage_objects_for_user', { p_user_id: work.target_id });
      check('list files', error);
      await removeFiles(service, (files as { bucket_id: string; name: string }[]).map((f) => ({ bucket: f.bucket_id, path: f.name })));
      check('message receipts', (await service.from('message_status').delete().eq('user_id', work.target_id)).error);
      const { error: deleteError } = await service.auth.admin.deleteUser(work.target_id);
      if (deleteError?.status !== 404) check('delete account', deleteError);
      return;
    }
    // The same emails members can ask for themselves, to the address their account has.
    case 'send_password_reset':
    case 'send_confirmation': {
      const { data, error } = await service.auth.admin.getUserById(work.target_id);
      check('read account', error);
      const email = data.user?.email;
      if (!email) throw new Error('no email address');
      const back = getOAuthRedirectUrl(origin);
      const sent = work.kind === 'send_password_reset'
        ? await service.auth.resetPasswordForEmail(email, { redirectTo: back })
        : await service.auth.resend({ type: 'signup', email, options: { emailRedirectTo: back } });
      check('send email', sent.error);
      return;
    }
    default:
      throw new Error('unknown kind of work');
  }
}
