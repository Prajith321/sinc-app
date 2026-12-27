import { AppState, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { createClient, type Session } from '@supabase/supabase-js';
import type { Database } from '@sinc/shared';
import { env } from './env';
import { secureSessionStorage } from './secureStorage';

/**
 * The same Supabase project (auth, Postgres + RLS, storage, realtime) as the website.
 * Only the public anon key ships in the app; all authorization is enforced by RLS.
 */
const url = env.supabaseUrl || 'https://not-configured.invalid';
const key = env.supabaseAnonKey || 'not-configured';
/** The library's own default, spelled out because `storedSession` reads it too. Changing it logs everyone out. */
const storageKey = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;

/** Whether this phone holds a login, also one that is too old to use until the server renews it. */
let holdsLogin = false;

/**
 * While a login cannot be renewed the library sends requests as a visitor, and the empty answers look like an
 * empty feed. Those requests fail like any other without a connection, and are repeated after the renewal.
 */
const fetchAsMember: typeof fetch = (input, init) => {
  const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const bearer = new Headers(init?.headers).get('Authorization');
  if (holdsLogin && !target.startsWith(`${url}/auth/`) && (!bearer || bearer === `Bearer ${key}`)) {
    return Promise.reject(new TypeError('Network request failed'));
  }
  return fetch(input, init);
};

export const supabase = createClient<Database>(
  url,
  key,
  {
    global: { fetch: fetchAsMember },
    auth: {
      storage: Platform.OS === 'web' ? undefined : secureSessionStorage,
      storageKey,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      // Links in emails are opened in a browser and finished by the website. With PKCE only the app that
      // asked for the email could finish them, so a password reset would end in an error.
      flowType: 'implicit',
    },
  },
);

supabase.auth.onAuthStateChange((event, session) => {
  // INITIAL_SESSION is also empty when an old login could not be renewed.
  if (session) holdsLogin = true;
  else if (event === 'SIGNED_OUT') holdsLogin = false;
});

/**
 * The login kept on this phone, without asking the server. `getSession` first renews an old login, and with
 * no internet it tries for half a minute and then answers that nobody is logged in.
 */
export async function storedSession(): Promise<Session | null> {
  if (Platform.OS === 'web') return null;
  const raw = await secureSessionStorage.getItem(storageKey);
  const stored = raw ? (JSON.parse(raw) as Session) : null;
  if (!stored?.user || !stored.refresh_token) return null;
  holdsLogin = true;
  return stored;
}

/**
 * For a login that is not finished yet. Nothing is stored, so closing the app halfway leaves no one logged in.
 * Google: the answer comes back to this app, and PKCE makes a stolen answer useless.
 * Password reset: the code opens a session that may only be used to choose the new password.
 */
export function createUnsavedClient() {
  // React Native has no Web Crypto. Without it the PKCE secret would be weak and sent unhashed.
  if (typeof globalThis.crypto?.subtle === 'undefined') {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: Crypto.getRandomValues, subtle: { digest: Crypto.digest } },
    });
  }
  return createClient(url, key, { auth: { storageKey: 'sinc-unsaved', flowType: 'pkce', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

// Refresh tokens only while the app is in the foreground (Supabase + Expo guidance).
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
