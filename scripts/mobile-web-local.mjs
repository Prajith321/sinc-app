// Runs the mobile app in a browser against the LOCAL Supabase stack, whatever apps/mobile/.env.local points at.
// Usage: node scripts/mobile-web-local.mjs   (port 8090, or PORT)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getLocalStack } from './local-supabase.mjs';

const { url, anonKey } = getLocalStack();
spawn(process.execPath, ['node_modules/expo/bin/cli', 'start', '--web', '--port', process.env.PORT ?? '8090'], {
  cwd: fileURLToPath(new URL('../apps/mobile', import.meta.url)),
  stdio: 'inherit',
  env: { ...process.env, BROWSER: 'none', EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey, EXPO_PUBLIC_SUPABASE_ANON_KEY: anonKey },
}).on('exit', (code) => process.exit(code ?? 1));
