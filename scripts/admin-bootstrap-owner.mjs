#!/usr/bin/env node
// Makes an existing SINC member the first owner of the admin area. Works once: the database refuses
// if there is an owner already. Later owners are added in the admin area.
//
//   npm run admin:bootstrap-owner -- --username <EXACT_SINC_USERNAME>            project in the environment or .env
//   npm run admin:bootstrap-owner -- --username <EXACT_SINC_USERNAME> --local    local Supabase stack
//
// Needs SUPABASE_URL and SUPABASE_SECRET_KEY. The key is never printed.
import readline from 'node:readline/promises';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { getLocalStack } from './local-supabase.mjs';

const args = process.argv.slice(2);
const username = args[args.indexOf('--username') + 1];
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
if (!args.includes('--username') || !username || username.startsWith('--')) fail('Usage: npm run admin:bootstrap-owner -- --username <EXACT_SINC_USERNAME> [--local]');

let url, key;
if (args.includes('--local')) {
  ({ url, serviceKey: key } = getLocalStack());
} else {
  dotenv.config({ path: '.env', quiet: true });
  url = process.env.SUPABASE_URL;
  key = process.env.SUPABASE_SECRET_KEY;
}
if (!url || !key) fail('Set SUPABASE_URL and SUPABASE_SECRET_KEY (server secret) first.');

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const must = ({ data, error }) => (error ? fail(`Stopped: ${error.message}`) : data);

if (must(await db.rpc('admin_has_owner'))) fail('SINC already has an owner. Add more owners in the admin area, under Team.');
const profile = must(await db.from('profiles').select('id, username, name, created_at').eq('username', username).maybeSingle());
if (!profile) fail(`No SINC member has exactly the username "${username}".`);

console.log(`
Project:   ${new URL(url).host}
Username:  ${profile.username}
Name:      ${profile.name}
Joined:    ${new Date(profile.created_at).toISOString().slice(0, 10)}

This person will control the SINC admin area.`);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = await rl.question('Type the username again to confirm: ');
rl.close();
if (answer.trim() !== profile.username) fail('Not confirmed. Nothing was changed.');

must(await db.rpc('admin_bootstrap_owner', { p_username: profile.username }));
console.log(`Done. @${profile.username} is the first owner. Next: log in to SINC as this person, open /admin and set up an authenticator app.`);
