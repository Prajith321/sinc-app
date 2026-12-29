import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { BirthDateParts } from '@sinc/shared';

/** The answers given so far. Kept in memory while the sign-up screens are open; the password is never stored. */
export interface SignUpDraft {
  email: string;
  name: string;
  birth: BirthDateParts;
  username: string;
  /** The name the username was made from, or null once the member typed their own. */
  usernameMadeFrom: string | null;
  password: string;
}

const EMPTY: SignUpDraft = { email: '', name: '', birth: { day: '', month: '', year: '' }, username: '', usernameMadeFrom: '', password: '' };

const Ctx = createContext<{ draft: SignUpDraft; update: (changes: Partial<SignUpDraft>) => void } | null>(null);

export function SignUpDraftProvider({ children }: { children: React.ReactNode }) {
  const [draft, setDraft] = useState(EMPTY);
  const update = useCallback((changes: Partial<SignUpDraft>) => setDraft((d) => ({ ...d, ...changes })), []);
  const value = useMemo(() => ({ draft, update }), [draft, update]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSignUpDraft() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSignUpDraft must be used inside <SignUpDraftProvider>');
  return ctx;
}
