// Runs the web app against the LOCAL Supabase stack, whatever .env.local points at.
// Usage: node scripts/web-local.mjs [dev|build|start]   (port 3100, or PORT)
import { spawn } from 'node:child_process';
import { getLocalStack } from './local-supabase.mjs';

const command = process.argv[2] ?? 'dev';
const { url, anonKey, serviceKey } = getLocalStack();
const args = ['node_modules/next/dist/bin/next', command, ...(command === 'build' ? [] : ['-p', process.env.PORT ?? '3100'])];
spawn(process.execPath, args, {
  stdio: 'inherit',
  env: {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey,
    SUPABASE_URL: url,
    VITE_SUPABASE_URL: url,
    SUPABASE_ANON_KEY: anonKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    SUPABASE_SECRET_KEY: serviceKey,
    SUPABASE_JWT_SECRET: '',
  },
}).on('exit', (code) => process.exit(code ?? 1));
