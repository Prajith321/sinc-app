import type { ReportReason, ReportTargetType } from '@sinc/shared';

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

export interface Person {
  id: string;
  username: string;
  name: string;
  avatar_url: string | null;
  on_team: boolean;
}

export type ReportState = 'waiting' | 'owner' | 'completed';
export interface ReportLine {
  target_type: ReportTargetType;
  target_id: string;
  /** First report, or for completed ones the time of the decision. */
  at: string;
  reports: number;
  reasons: ReportReason[];
  from_team: boolean;
  /** Null when the account no longer exists. */
  person: Person | null;
  excerpt?: string | null;
  earlier_actions?: number;
  asked?: { by: string; note: string } | null;
  decisions?: string[] | null;
  decided_by?: string | null;
}
export interface ReportList {
  items: ReportLine[];
  counts: { waiting: number; late: number; owner: number };
}

export interface Suspension {
  reason: string;
  created_at: string;
  ends_at: string | null;
  by: string | null;
  by_owner: boolean;
}
export interface HistoryEntry {
  id: string;
  created_at: string;
  action: string;
  reason: string | null;
  actor_username: string | null;
  details: { content_type?: ReportTargetType; days?: number };
}
export interface Report {
  target_type: ReportTargetType;
  target_id: string;
  person: Person | null;
  content: { body: string | null; created_at: string; place: string | null; files: { n: number; name: string; mime: string }[] } | null;
  removed: { body: string | null; file_count: number; removed_at: string; by: string | null } | null;
  reports: { id: string; reason: ReportReason; details: string | null; created_at: string; status: string; origin: 'member' | 'support' | 'moderator'; raised_by: string | null }[];
  state: ReportState;
  log: { id: string; created_at: string; action: string; reason: string | null; by: string | null; details: { days?: number } }[];
  suspension: Suspension | null;
  history: HistoryEntry[];
}

export interface PassedReport {
  id: string;
  created_at: string;
  reviewed_at: string | null;
  reason: ReportReason;
  note: string;
  person: Person | null;
  state: ReportState;
}

export type WordCategory = 'spam' | 'scam' | 'sexual' | 'hate' | 'violence' | 'other';
export interface WordList {
  total: number;
  items: { term: string; category: WordCategory }[];
}

export interface MemberLine extends Person {
  created_at: string;
  suspended: boolean;
}
export interface Member {
  person: Person;
  created_at: string;
  email_confirmed: boolean;
  /** Null for roles that may not see it. */
  email: string | null;
  is_private: boolean;
  is_verified: boolean;
  /** When they asked for the badge, while nobody has answered. */
  verification_requested_at: string | null;
  /** Null for a private account. */
  profile: { role: string | null; bio: string | null; domains: string[] | null; links: string[] } | null;
  suspension: Suspension | null;
  warnings: number;
  suspensions: number;
  /** Null for support. */
  history: HistoryEntry[] | null;
  reports: { target_type: ReportTargetType; target_id: string; at: string; reports: number; reasons: ReportReason[]; state: ReportState }[] | null;
}

/** How many in a period, and in the one before it. */
export interface Compared {
  today: number;
  yesterday: number;
  week: number;
  week_before: number;
  month: number;
  month_before: number;
}
export interface Dashboard {
  totals: { members: number; verified: number; posts: number; comments: number; likes: number; messages: number; stories: number };
  joined: Compared;
  posted: Compared;
  seen: { today: number; week: number; month: number };
  over_time: Record<'day' | 'week' | 'month', { from: string; members: number; posts: number }[]>;
  hubs: { id: string; posts: number }[];
  /** Null for support. */
  verification: { waiting: number; oldest: { person: Person; at: string }[] } | null;
  suspended: number;
  /** Null for support. */
  reports: { waiting: number; late: number; owner: number; line: { target_type: ReportTargetType; target_id: string; at: string }[] } | null;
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
