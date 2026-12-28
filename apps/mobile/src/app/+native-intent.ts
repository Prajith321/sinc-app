/**
 * Google returns to sinc://auth-callback, which the sign-in page that opened it is already waiting for
 * (AuthProvider.signInWithGoogle). It is not a screen, so the router must not open it.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (!path.includes('auth-callback')) return path;
  return initial ? '/' : null;
}
