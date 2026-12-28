import type { CompletionSection, MyVerification, ReportReason, ReportTargetType, VerificationStatus } from '@sinc/shared';

export type Role = 'owner' | 'moderator' | 'support' | 'verification_team';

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
  /** The newest request, whatever became of it. */
  verification_request: { id: string; status: RequestStatus } | null;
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
  suspended: number;
  /** Null for support. */
  reports: { waiting: number; late: number; owner: number; line: { target_type: ReportTargetType; target_id: string; at: string }[] } | null;
}

/** Where a request for the verified badge stands. */
export type RequestStatus = Exclude<VerificationStatus, 'not_eligible' | 'eligible'>;
export type RequestSource = 'manual' | 'automatic' | 'team';
type Periods = Record<'today' | 'week' | 'month', number>;
export interface VerificationFigures {
  members: number;
  verified: number;
  total: number;
  status: Record<RequestStatus, number>;
  mine: number;
  unassigned: number;
  oldest_open_at: string | null;
  submitted: Periods;
  /** From sending to the decision, over the last 30 days. */
  average_seconds: number | null;
  decided: { approved: Periods; declined: Periods };
  over_time: Record<'day' | 'week' | 'month', { from: string; submitted: number; approved: number; declined: number }[]>;
  mode: MyVerification['mode'];
}
export interface VerificationLine {
  id: string;
  person: Person;
  account_created_at: string;
  completion: number;
  submitted_at: string;
  source: RequestSource;
  status: RequestStatus;
  assigned_to: string | null;
  mine: boolean;
  /** The member answered a question and nobody has decided since. */
  answered: boolean;
  updated_at: string;
  decided_at: string | null;
}
export interface VerificationList {
  total: number;
  page: number;
  page_size: number;
  items: VerificationLine[];
}
export type VerificationEventKind = 'submitted' | 'assigned' | 'released' | 'started' | 'info_requested' | 'info_sent' | 'approved' | 'declined' | 'revoked' | 'note';
export interface VerificationRequest {
  id: string;
  status: RequestStatus;
  source: RequestSource;
  submitted_at: string;
  updated_at: string;
  decided_at: string | null;
  person: Person;
  account_created_at: string;
  is_verified: boolean;
  is_private: boolean;
  suspended: boolean;
  steps: Partial<Record<CompletionSection, boolean>>;
  completion: number;
  /** Null for a private profile whose owner has not agreed to a review. */
  profile: { headline: string | null; bio: string | null; profession_type: string | null; skills: string[]; domains: string[]; links: string[] } | null;
  assigned_to: { id: string; username: string } | null;
  question: string | null;
  info_text: string | null;
  info_sent_at: string | null;
  /** False when the member asked again after this one. */
  newest: boolean;
  events: { id: string; at: string; event: VerificationEventKind; by: string | null; by_kind: 'member' | 'team' | 'system'; from: RequestStatus | null; to: RequestStatus | null; message: string | null; note: string | null; assigned_to: string | null }[];
  earlier: { id: string; status: RequestStatus; submitted_at: string; decided_at: string | null; message: string | null; decided_by: string | null }[];
}
export interface Reviewer {
  person: Person;
  role: Role;
  waiting: number;
  needs_info: number;
  /** The last 30 days. */
  approved: number;
  declined: number;
  asked: number;
  last_at: string | null;
  average_seconds: number | null;
}
export interface VerificationNews {
  unread: number;
  items: { id: string; request_id: string; at: string; event: 'submitted' | 'assigned' | 'info_sent'; username: string; unread: boolean }[];
}
