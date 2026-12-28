import { createContext, useContext } from 'react';
import type { AdminCallInput, AdminCallName } from './calls';
import type { AdminSession } from './types';

export interface AdminValue {
  me: Extract<AdminSession, { state: 'ready' }>;
  /** For showing or hiding controls only. The database decides. */
  can: (action: string) => boolean;
  /** Runs a change. Asks for a new authenticator code first when the database wants one. */
  run: <N extends AdminCallName>(name: N, input: AdminCallInput<N>, requestId?: string) => Promise<{ ok: true; unfinished?: boolean }>;
  askingCode: boolean;
  signOut: () => Promise<void>;
}

export const AdminContext = createContext<AdminValue | null>(null);

export function useAdmin(): AdminValue {
  const value = useContext(AdminContext);
  if (!value) throw new Error('useAdmin is used outside the admin area');
  return value;
}
