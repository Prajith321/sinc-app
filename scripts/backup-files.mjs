// Copies every stored file of a Supabase project to a folder, with a list of sizes and checksums. Only reads.
// Usage: node scripts/backup-files.mjs <env file with SUPABASE_URL and SUPABASE_SECRET_KEY> <folder outside the repository>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

const [envFile, folder] = process.argv.slice(2);
if (!envFile || !folder) throw new Error('Usage: node scripts/backup-files.mjs <env file> <folder>');
const env = dotenv.parse(readFileSync(envFile));
const db = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const { data: buckets, error } = await db.storage.listBuckets();
if (error) throw error;
const list = [];
async function walk(b, prefix) {
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.storage.from(b).list(prefix, { limit: 1000, offset }); if (error) throw error;
    for (const f of data) { const path = prefix ? `${prefix}/${f.name}` : f.name; if (f.id) list.push([b, path, f.metadata]); else await walk(b, path); }
    if (data.length < 1000) return;
  }
}
for (const b of buckets) await walk(b.id, '');
const files = [];
for (const [bucket, path, meta] of list) {
  const { data, error } = await db.storage.from(bucket).download(path); if (error) throw error;
  const bytes = Buffer.from(await data.arrayBuffer()); if (bytes.length !== meta.size) throw new Error('size differs');
  const to = join(folder, 'files', bucket, path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, bytes);
  files.push({ bucket, path, size: bytes.length, type: meta.mimetype, sha256: createHash('sha256').update(bytes).digest('hex') });
}
writeFileSync(join(folder, 'files.json'), JSON.stringify({ buckets: buckets.map((b) => ({ id: b.id, public: b.public, limit: b.file_size_limit, types: b.allowed_mime_types })), files }, null, 1));
console.log('buckets', buckets.map((b) => `${b.id}:${b.public ? 'public' : 'private'}`).join(' '), '| files', files.length, 'bytes', files.reduce((n, f) => n + f.size, 0));
