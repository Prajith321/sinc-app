/** Public runtime configuration. EXPO_PUBLIC_* values are inlined at build time. */
const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
// Publishable key (sb_publishable_...) or legacy anon key; both are public and RLS protects the data.
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
// The website finishes the links in emails and shows the terms, so the app cannot do without it.
const webUrl = process.env.EXPO_PUBLIC_WEB_URL ?? '';

export const env = {
  supabaseUrl: url,
  supabaseAnonKey: anonKey,
  webUrl,
  isConfigured: Boolean(url && anonKey && webUrl),
  // Both need a setting on the Supabase project first (docs/MOBILE-AUTH.md), so they are off unless a build turns them on.
  /** "Continue with Google". Needs sinc://** in the project's redirect URLs. */
  googleSignIn: process.env.EXPO_PUBLIC_GOOGLE_SIGN_IN === '1',
  /** Six-digit codes instead of links. Needs the email templates in supabase/templates. */
  emailCodes: process.env.EXPO_PUBLIC_EMAIL_CODES === '1',
};
