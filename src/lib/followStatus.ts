/** What a member's Follow button should say about another member. */
export type FollowStatus = 'none' | 'pending_sent' | 'pending_received' | 'accepted';

export interface FollowRow {
  follower_user_id: string;
  following_user_id: string;
  status?: string | null;
  [key: string]: any;
}

/**
 * Reads the follow rows between two members from one side.
 * There can be two rows, one per direction, when both members sent a request.
 */
export function resolveFollowStatus<T extends FollowRow>(rows: T[] | null | undefined, currentUserId: string): { status: FollowStatus; request: T | null } {
  const all = rows ?? [];
  const pending = all.filter((r) => r.status === 'pending');
  const accepted = all.find((r) => r.status === 'accepted');
  if (accepted) return { status: 'accepted', request: accepted };
  const sent = pending.find((r) => r.follower_user_id === currentUserId);
  if (sent) return { status: 'pending_sent', request: sent };
  if (pending[0]) return { status: 'pending_received', request: pending[0] };
  return { status: 'none', request: all[0] ?? null };
}
