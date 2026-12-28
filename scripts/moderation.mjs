#!/usr/bin/env node
// Reads SINC content reports from a terminal, for when the admin area cannot be opened.
//
//   node scripts/moderation.mjs list [--all]                 open + reviewing reports, oldest first
//   node scripts/moderation.mjs show <report-id>             the report and the reported content
//
// Decisions are made at /admin only, so that every one of them is in the activity log.
//
// Uses NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SECRET_KEY from .env (service role: bypasses RLS).
// Never commit .env.
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const envText = ['.env', '.env.local'].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const env = (k) => (envText.match(new RegExp(`^${k}\\s*=\\s*"?([^"\\r\\n]+)"?`, 'm')) || [])[1];
const url = env('NEXT_PUBLIC_SUPABASE_URL');
const key = env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !key) {
  console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const [cmd, ...args] = process.argv.slice(2).filter((a) => a !== '--all');

const TABLE = { post: ['posts', 'user_id', 'content'], comment: ['post_comments', 'user_id', 'content'], message: ['messages', 'sender_id', 'content'], domain_message: ['domain_messages', 'user_id', 'content'], update: ['updates', 'user_id', 'content'], profile: ['profiles', 'id', 'bio'] };

async function getReport(id) {
  const { data, error } = await db.from('content_reports').select('*').eq('id', id).maybeSingle();
  if (error || !data) throw new Error(error?.message || `No report ${id}`);
  return data;
}

async function getTarget(r) {
  const [table, , col] = TABLE[r.target_type] || [];
  if (!table) return null;
  const { data } = await db.from(table).select(`id, ${col}`).eq('id', r.target_id).maybeSingle();
  return data ? { table, text: data[col] } : { table, text: null };
}

const actions = {
  async list() {
    let q = db.from('content_reports').select('id, target_type, reason, details, status, created_at, target_user_id').order('created_at', { ascending: true }).limit(100);
    if (!process.argv.includes('--all')) q = q.in('status', ['open', 'reviewing']);
    const { data, error } = await q;
    if (error) throw error;
    if (!data.length) return console.log('No reports to review.');
    for (const r of data) {
      const hours = ((Date.now() - new Date(r.created_at).getTime()) / 3.6e6).toFixed(1);
      console.log(`${r.id}  ${r.status.padEnd(9)} ${r.target_type.padEnd(14)} ${r.reason.padEnd(12)} ${hours}h old${Number(hours) > 24 ? '  ⚠ over 24 h' : ''}`);
    }
  },
  async show(id) {
    const r = await getReport(id);
    const t = await getTarget(r);
    console.log(JSON.stringify({ ...r, content: t?.text ?? '(content no longer exists)' }, null, 2));
  },
};

const run = actions[cmd];
if (!run) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(cmd ? 1 : 0);
}
run(...args).catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
