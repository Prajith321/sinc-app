export type Role = 'owner' | 'moderator' | 'support';

export type AdminSession =
  | { state: 'expired' }
  | { state: 'setup' | 'code'; role: Role; username: string }
  | { state: 'ready'; role: Role; id: string; username: string; name: string; avatar_url: string | null; actions: string[] };

export interface TeamMember {
  user_id: string;
  username: string;
  name: string;
  avatar_url: string | null;
  role: Role;
  status: 'active' | 'invited' | 'expired';
  authenticator: boolean;
  added_by: string | null;
  created_at: string;
  accepted_at: string | null;
  setup_expires_at: string | null;
  last_owner: boolean;
}

export interface LogEntry {
  id: string;
  created_at: string;
  actor_username: string | null;
  actor_role: Role | null;
  action: string;
  target_id: string | null;
  target_username: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  result: 'done' | 'started' | 'failed' | 'refused';
}

export interface OpenOperation {
  id: string;
  kind: string;
  target_username: string | null;
  reason: string | null;
  status: 'waiting' | 'running' | 'failed';
  attempts: number;
  created_at: string;
}
