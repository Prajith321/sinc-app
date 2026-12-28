import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cleanUsername, usernameProblem } from '@sinc/shared';
import { isUsernameAvailable } from './profileService';

export const USERNAME_TAKEN = 'This username is taken. Try another one';
export const USERNAME_UNCHECKED = 'We could not check this username. Check your connection and try again';

export type UsernameState = 'idle' | 'invalid' | 'checking' | 'available' | 'taken' | 'failed';

export function useDebounced<T>(value: T, delay = 400): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Asks the database whether a username is free while the member types. `current` is the one they already have. */
export function useUsernameCheck(typed: string, current = ''): { state: UsernameState; message: string } {
  const username = cleanUsername(typed);
  const settled = useDebounced(username);
  const own = Boolean(current) && username === current.toLowerCase();
  const problem = username && !own ? usernameProblem(username) : '';
  const check = useQuery({
    queryKey: ['username-available', settled],
    queryFn: () => isUsernameAvailable(settled),
    enabled: Boolean(username) && !own && !problem && settled === username,
    // Someone else can take it at any moment, so an old answer is never reused.
    staleTime: 0,
    gcTime: 0
  });

  if (!username) return { state: 'idle', message: '' };
  if (own) return { state: 'available', message: 'This is your username' };
  if (problem) return { state: 'invalid', message: problem };
  if (settled !== username || check.isFetching) return { state: 'checking', message: 'Checking…' };
  if (check.isError) return { state: 'failed', message: USERNAME_UNCHECKED };
  return check.data ? { state: 'available', message: `@${username} is available` } : { state: 'taken', message: USERNAME_TAKEN };
}
