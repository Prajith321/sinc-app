// Runs every tests/db/*.sql file against the local Supabase database container.
// Usage: npm run test:db   (requires `npm run db:start`)
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const container = process.env.SINC_DB_CONTAINER || 'supabase_db_sinc';
let failed = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
  const r = spawnSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], {
    // A line `--include file` pulls in shared set-up; psql reads stdin, so it cannot do this itself.
    input: readFileSync(join(dir, file), 'utf8').replace(/^--include (\S+)$/gm, (_, name) => readFileSync(join(dir, name), 'utf8')),
    encoding: 'utf8',
  });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${file}`);
  if (!ok) console.log((r.stderr || r.stdout || '').trim());
}
process.exit(failed ? 1 : 0);
