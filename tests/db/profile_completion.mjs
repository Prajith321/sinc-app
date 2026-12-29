// "Is this profile complete?" is asked in two places: profileCompletion() shows it in the forms of the app, and
// app_private.profile_steps() decides who may ask for the verified badge. Both get the same profiles here, on the LOCAL
// Supabase stack, in a transaction that is taken back. Usage: npm run test:db  (requires `npm run db:start`).
import { registerHooks } from 'node:module';
import { spawnSync } from 'node:child_process';

// The shared sources import each other without the file ending.
registerHooks({ resolve: (name, context, next) => next(/^\.\.?\/[^.]+$/.test(name) ? `${name}.ts` : name, context) });
const { profileCompletion } = await import('../../packages/shared/src/validation/profile.ts');

const whole = { name: 'Asha Rao', role: 'Product designer', profession_type: 'professional', location_city: 'Pune', location_country: 'India', skills: ['Figma', 'Research', 'Writing'], domains: ['design'] };
const cases = [
  whole,
  { name: null, role: null, profession_type: null, location_city: null, location_country: null, skills: null, domains: null },
  { ...whole, role: 'Member' }, { ...whole, role: '  ' }, { ...whole, role: null }, { ...whole, name: ' ' },
  { ...whole, profession_type: null }, { ...whole, profession_type: '' }, { ...whole, profession_type: ' \t' },
  { ...whole, location_city: null }, { ...whole, location_country: null }, { ...whole, location_city: ' ', location_country: 'India' },
  { ...whole, skills: [] }, { ...whole, skills: ['a', 'b'] }, { ...whole, skills: ['a', 'b', 'c', 'd'] },
  { ...whole, domains: [] }, { ...whole, domains: null }, { ...whole, skills: null, domains: null, role: 'Member' },
];

const text = (v) => (v === null ? 'NULL' : `'${v.replaceAll("'", "''")}'`);
const list = (v) => (v === null ? 'NULL' : `ARRAY[${v.map(text)}]::text[]`);
const sql = `BEGIN;
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE one AS SELECT gen_random_uuid() AS id;
ALTER TABLE public.profiles ALTER COLUMN name DROP NOT NULL, ALTER COLUMN username DROP NOT NULL;
INSERT INTO public.profiles (id, name, username) SELECT id, 'x', 'pc_' || left(id::text, 8) FROM one;
INSERT INTO public.user_private_details (user_id) SELECT id FROM one;
${cases.map((c) => `UPDATE public.profiles SET name = ${text(c.name)}, role = ${text(c.role)}, profession_type = ${text(c.profession_type)}, skills = ${list(c.skills)}, domains = ${list(c.domains)} WHERE id = (SELECT id FROM one);
UPDATE public.user_private_details SET location_city = ${text(c.location_city)}, location_country = ${text(c.location_country)} WHERE user_id = (SELECT id FROM one);
SELECT jsonb_build_object('steps', s, 'pct', app_private.steps_percent(s)) FROM app_private.profile_steps((SELECT id FROM one)) s;`).join('\n')}
ROLLBACK;`;
const run = spawnSync('docker', ['exec', '-i', process.env.SINC_DB_CONTAINER || 'supabase_db_sinc', 'psql', '-U', 'postgres', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' });
if (run.status !== 0) {
  console.error(run.stderr);
  process.exit(1);
}
const answers = run.stdout.trim().split('\n').map((line) => JSON.parse(line));
let failed = answers.length === cases.length ? 0 : 1;
cases.forEach((c, i) => {
  const { steps, pct } = profileCompletion(c);
  const mine = JSON.stringify([pct, ...steps.filter((s) => s.required).map((s) => [s.key, s.done])]);
  const theirs = JSON.stringify([answers[i]?.pct, ...steps.filter((s) => s.required).map((s) => [s.key, answers[i]?.steps[s.key]])]);
  if (mine === theirs) return;
  failed++;
  console.log(`FAIL case ${i + 1}: ${JSON.stringify(c)}\n     app      ${mine}\n     database ${theirs}`);
});
console.log(`${failed ? 'FAIL' : 'PASS'} the app and the database agree on ${cases.length} profiles`);
process.exit(failed ? 1 : 0);
