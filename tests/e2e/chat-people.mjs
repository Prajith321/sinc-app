import { ensureUser, signedInClient } from '../../scripts/local-supabase.mjs';

export const must = ({ data, error }) => {
  if (error) throw error;
  return data;
};

/** Three local test members with no conversations or blocks between them. Passwords are new on every run. */
export async function preparePeople(stack, admin) {
  const people = {};
  for (const [key, name] of [['asha', 'Asha Kumar'], ['ben', 'Ben Osei'], ['cleo', 'Cleo Martin']]) {
    const email = `qa-chat-${key}@sinc.test`;
    people[key] = { email, name, ...(await ensureUser(admin, email, name)) };
  }
  const ids = Object.values(people).map((p) => p.id);
  must(await admin.from('profiles').update({ onboarding_completed: true, is_private: false }).in('id', ids));
  for (const p of Object.values(people)) must(await (await signedInClient(stack, p.email, p.password)).rpc('confirm_signup_terms'));
  must(await admin.from('blocked_users').delete().or(`blocker_user_id.in.(${ids}),blocked_user_id.in.(${ids})`));
  const old = must(await admin.from('conversation_members').select('conversation_id').in('user_id', ids));
  if (old.length) must(await admin.from('conversations').delete().in('id', old.map((r) => r.conversation_id)));
  return people;
}
