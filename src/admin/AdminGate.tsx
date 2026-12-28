'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { notFound } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthContext';
import { AdminError, adminCall, adminKey } from './api';
import { AdminContext, type AdminValue } from './context';
import { AdminShell } from './AdminShell';
import { CodeDialog, CodeScreen, ExpiredScreen, SetupScreen } from './Authenticator';
import type { AdminSession } from './types';
import { LoadError } from './ui';

/**
 * Decides what a visitor to /admin sees. It only chooses the screen: every request is checked again
 * by the server and the database, so changing this file in a browser gives nobody any data.
 */
export function AdminGate({ children }: { children: React.ReactNode }) {
  const { loadingSession, isAuthenticated, user, logout } = useAuth();
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: adminKey('session', user?.id),
    queryFn: () => adminCall<AdminSession, 'session'>('session', {}),
    enabled: isAuthenticated && Boolean(user?.id),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    retry: (count, error) => count < 2 && !(error instanceof AdminError && error.code === 'not_found'),
  });
  const hidden = (!loadingSession && !isAuthenticated) || (session.error instanceof AdminError && session.error.code === 'not_found');
  useEffect(() => {
    // Nothing the team saw stays in memory once access ends.
    if (hidden) queryClient.removeQueries({ queryKey: adminKey(), predicate: (q) => q.queryKey[1] !== 'session' });
  }, [hidden, queryClient]);

  // One dialog for "enter a new code", shared by every action that needs one.
  const [askingCode, setAskingCode] = useState(false);
  const waiting = useRef<{ resolve: () => void; reject: (e: Error) => void } | null>(null);
  const answerCode = useCallback((accepted: boolean) => {
    setAskingCode(false);
    if (accepted) waiting.current?.resolve();
    else waiting.current?.reject(new AdminError('cancelled', 'Cancelled. Nothing was changed.'));
    waiting.current = null;
  }, []);
  const run = useCallback<AdminValue['run']>(async (name, input, requestId = crypto.randomUUID()) => {
    try {
      return await adminCall(name, input, requestId);
    } catch (error) {
      if (!(error instanceof AdminError && error.code === 'code_needed')) throw error;
      await new Promise<void>((resolve, reject) => {
        waiting.current = { resolve, reject };
        setAskingCode(true);
      });
      return adminCall(name, input, requestId);
    }
  }, []);

  const signOut = useCallback(async () => {
    await logout();
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so nothing stays in memory
    window.location.assign('/login');
  }, [logout]);

  const me = session.data;
  const value = useMemo<AdminValue | null>(
    () => (me?.state === 'ready' ? { me, can: (action) => me.actions.includes(action), run, askingCode, signOut } : null),
    [me, run, askingCode, signOut],
  );

  if (hidden) notFound();
  if (!me) {
    if (session.isError) return <main id="sinc-main-content" className="adm-center"><LoadError error={session.error} onRetry={() => session.refetch()} /></main>;
    return <main id="sinc-main-content" className="adm-center" aria-busy="true" />;
  }
  if (me.state === 'expired') return <ExpiredScreen onSignOut={signOut} />;
  if (me.state === 'setup') return <SetupScreen username={me.username} role={me.role} onDone={() => session.refetch()} onSignOut={signOut} />;
  if (me.state === 'code') return <CodeScreen username={me.username} onDone={() => session.refetch()} onSignOut={signOut} />;
  return (
    <AdminContext.Provider value={value}>
      <AdminShell>{children}</AdminShell>
      <CodeDialog open={askingCode} onDone={() => answerCode(true)} onCancel={() => answerCode(false)} />
    </AdminContext.Provider>
  );
}
