import { AppState, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@sinc/shared';
import { env } from './env';
import { secureSessionStorage } from './secureStorage';

/**
 * The same Supabase project (auth, Postgres + RLS, storage, realtime) as the website.
 * Only the public anon key ships in the app; all authorization is enforced by RLS.
 */
const url = env.supabaseUrl || 'https://not-configured.invalid';
const key = env.supabaseAnonKey || 'not-configured';

export const supabase = createClient<Database>(
  url,
  key,
  {
    auth: {
      storage: Platform.OS === 'web' ? undefined : secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      // Links in emails are opened in a browser and finished by the website. With PKCE only the app that
      // asked for the email could finish them, so a password reset would end in an error.
      flowType: 'implicit',
    },
  },
);

/**
 * For Google only, where the answer comes back to this app: PKCE makes a stolen answer useless.
 * Nothing is stored; the session it returns is handed to the main client.
 */
export function createOAuthClient() {
  // React Native has no Web Crypto. Without it the PKCE secret would be weak and sent unhashed.
  if (typeof globalThis.crypto?.subtle === 'undefined') {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: Crypto.getRandomValues, subtle: { digest: Crypto.digest } },
    });
  }
  return createClient(url, key, { auth: { storageKey: 'sinc-oauth', flowType: 'pkce', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

// Refresh tokens only while the app is in the foreground (Supabase + Expo guidance).
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
