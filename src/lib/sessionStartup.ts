'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

const PENDING_LOGIN_KEY = 'sinc_pending_login';
const RETURN_URL_KEY = 'sinc_return_url';

export function sanitizeReturnUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) return null;

  const pathPart = trimmed.split('?')[0].split('#')[0].toLowerCase();
  if (pathPart === '/login' || pathPart === '/signup' || pathPart === '/forgot-password') {
    return null;
  }
  return trimmed;
}

export function saveReturnUrl(url: string): void {
  const safe = sanitizeReturnUrl(url);
  if (safe && typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(RETURN_URL_KEY, safe);
    } catch (_) {}
  }
}

export function consumeReturnUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.sessionStorage.getItem(RETURN_URL_KEY);
    window.sessionStorage.removeItem(RETURN_URL_KEY);
    return sanitizeReturnUrl(saved);
  } catch (_) {
    return null;
  }
}

export function markPendingLogin(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PENDING_LOGIN_KEY, '1');
  } catch (_) {}
}

export function hasOAuthTokensInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = window.location.search;
    const hash = window.location.hash;
    return (
      search.includes('code=') ||
      hash.includes('access_token=') ||
      hash.includes('refresh_token=') ||
      search.includes('type=recovery') ||
      search.includes('type=signup') ||
      search.includes('type=invite') ||
      hash.includes('type=recovery') ||
      hash.includes('type=signup')
    );
  } catch (_) {
    return false;
  }
}

export function isPendingLogin(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(PENDING_LOGIN_KEY) === '1' || hasOAuthTokensInUrl();
  } catch (_) {
    return false;
  }
}

export function clearPendingLogin(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(PENDING_LOGIN_KEY);
    window.sessionStorage.removeItem('sinc_pending_oauth');
  } catch (_) {}
}

interface SessionStartupOptions {
  isAuthenticated: boolean;
  loadingSession: boolean;
  onNavigateToReturnUrl: (url: string) => void;
}

/** After sign-in, opens the page the member first asked for. Reports a session check that takes too long. */
export function useSessionStartup({ isAuthenticated, loadingSession, onNavigateToReturnUrl }: SessionStartupOptions) {
  const [startupTimedOut, setStartupTimedOut] = useState<boolean>(false);
  // null until the first session check has finished
  const wasAuthenticatedRef = useRef<boolean | null>(null);

  // 12-second safety fallback timer
  useEffect(() => {
    if (!loadingSession) {
      setStartupTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setStartupTimedOut(true), 12000);
    return () => clearTimeout(timer);
  }, [loadingSession]);

  useEffect(() => {
    if (loadingSession) return;
    const wasAuthenticated = wasAuthenticatedRef.current;
    if (wasAuthenticated === isAuthenticated) return;
    wasAuthenticatedRef.current = isAuthenticated;

    if (isAuthenticated) {
      // Signed in on this page, or came back signed in from Google or an email link
      const justSignedIn = wasAuthenticated === false || isPendingLogin();
      clearPendingLogin();
      const returnUrl = justSignedIn ? consumeReturnUrl() : null;
      if (returnUrl) onNavigateToReturnUrl(returnUrl);
    } else if (wasAuthenticated) {
      clearPendingLogin();
    }
  }, [loadingSession, isAuthenticated, onNavigateToReturnUrl]);

  // Handle retry from 12s timeout screen
  const handleRetry = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }, []);

  // Handle proceed to sign-in from 12s timeout screen
  const handleGoToSignIn = useCallback(() => {
    if (typeof window !== 'undefined') {
      try {
        for (let i = window.localStorage.length - 1; i >= 0; i--) {
          const key = window.localStorage.key(i);
          if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
            window.localStorage.removeItem(key);
          }
        }
      } catch (_) {}
      clearPendingLogin();
      window.location.href = '/login';
    }
  }, []);

  return { startupTimedOut, handleRetry, handleGoToSignIn };
}
