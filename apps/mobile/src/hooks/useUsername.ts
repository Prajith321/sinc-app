import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cleanUsername, usernameIdeas, usernameProblem } from '@sinc/shared';
import { supabase } from '@/lib/supabase';

export type UsernameState = 'idle' | 'invalid' | 'checking' | 'available' | 'taken' | 'failed';

const TYPING_PAUSE_MS = 400;
const IDEAS_SHOWN = 3;

/** One check for the website and the app: the database decides (username_available). */
export async function isUsernameAvailable(username: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('username_available', { p_username: username });
  if (error) throw error;
  return data === true;
}

/** A free username made from a full name. */
export async function suggestUsername(name: string): Promise<string> {
  const { data, error } = await supabase.rpc('suggest_username', { p_name: name });
  if (error) throw error;
  return data;
}

async function freeIdeas(username: string): Promise<string[]> {
  const ideas = usernameIdeas(username);
  const free = await Promise.all(ideas.map(isUsernameAvailable));
  return ideas.filter((_, i) => free[i]).slice(0, IDEAS_SHOWN);
}

/**
 * Checks a username while the member types, and offers free ones when it is taken.
 * `current` is the one they already have.
 */
export function useUsername(typed: string, current = ''): { state: UsernameState; message: string; ideas: string[]; retry: () => void } {
  const username = cleanUsername(typed);
  const [settled, setSettled] = useState(username);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(username), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [username]);

  const own = Boolean(current) && username === current.toLowerCase();
  const problem = username && !own ? usernameProblem(username) : '';
  const check = useQuery({
    queryKey: ['username-available', settled],
    queryFn: () => isUsernameAvailable(settled),
    enabled: Boolean(username) && !own && !problem && settled === username,
    // Someone else can take it at any moment, so an old answer is never reused.
    staleTime: 0,
    gcTime: 0,
    retry: 1,
    // Offline, fail and say so instead of waiting without a word.
    networkMode: 'always',
  });
  const taken = Boolean(username) && !own && !problem && settled === username && check.data === false && !check.isFetching;
  const ideas = useQuery({ queryKey: ['username-ideas', settled], queryFn: () => freeIdeas(settled), enabled: taken, staleTime: 0, gcTime: 0 });

  const answer = (state: UsernameState, message: string) => ({ state, message, ideas: taken ? (ideas.data ?? []) : [], retry: () => void check.refetch() });
  if (!username) return answer('idle', '');
  if (own) return answer('available', 'This is your username');
  if (problem) return answer('invalid', problem);
  if (settled !== username || check.isFetching) return answer('checking', 'Checking…');
  if (check.isError) return answer('failed', 'We could not check this username. Check your connection and try again.');
  return taken ? answer('taken', `${username} is taken`) : answer('available', `${username} is available`);
}
