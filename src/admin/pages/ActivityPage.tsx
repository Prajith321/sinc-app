'use client';

import React, { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { History, SlidersHorizontal } from 'lucide-react';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { useAdmin } from '../context';
import type { LogEntry } from '../types';
import { Empty, LoadError, Loading, PageHead, SelectField, Tag, type Tone } from '../ui';
import { ACTION_NAME, actionName, formatDateTime, RESULT_NAME, ROLE_NAME } from '../words';

const RESULT_TONE: Record<LogEntry['result'], Tone> = { done: 'good', started: 'neutral', failed: 'bad', refused: 'warn' };
const REFUSED_WHY: Record<string, string> = {
  not_allowed: 'their role does not allow it',
  team_protected: 'the person is on the team',
  last_owner: 'SINC needs an owner',
  owner_set: 'an owner set it',
  too_long: 'longer than 30 days',
};
const NO_FILTERS = { actor: '', action: '', member: '', from: '', to: '', result: '' };
const PAGE = 50;

/** The day someone picked, in their own time zone. */
const dayStart = (day: string, add = 0) => {
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d + add).toISOString();
};

export function ActivityPage() {
  const { can } = useAdmin();
  const asked = { ...NO_FILTERS, actor: useSearchParams().get('actor') ?? '' }; // from a link to one person's work
  const [draft, setDraft] = useState(asked);
  const [filters, setFilters] = useState(asked);
  const [showFilters, setShowFilters] = useState(false); // on a phone they start closed
  useAdminTitle('Activity log');
  const all = can('view_full_log');
  const log = useInfiniteQuery({
    queryKey: adminKey('activity', filters),
    initialPageParam: null as LogEntry | null,
    queryFn: ({ pageParam }) =>
      adminCall<LogEntry[]>('activity', {
        p_actor: filters.actor,
        p_action: filters.action,
        p_member: filters.member,
        p_result: (filters.result || null) as LogEntry['result'] | null,
        p_from: dayStart(filters.from),
        p_to: dayStart(filters.to, 1),
        p_before: pageParam?.created_at ?? null,
        p_before_id: pageParam?.id ?? null,
      }),
    getNextPageParam: (page) => (page.length === PAGE ? page[PAGE - 1] : undefined),
  });
  const entries = log.data?.pages.flat() ?? [];
  const filtered = Object.values(filters).some(Boolean);
  const set = (key: keyof typeof NO_FILTERS) => (value: string) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <>
      <PageHead title="Activity log" intro={all ? 'Everything the team did, newest first. Entries cannot be changed or removed.' : 'What you did here, newest first. Entries cannot be changed or removed.'}>
        <button type="button" className="sinc-btn sinc-btn-secondary adm-phone-only" aria-expanded={showFilters} aria-controls="adm-log-filters" onClick={() => setShowFilters((v) => !v)}>
          <SlidersHorizontal size={16} aria-hidden /> Filters
        </button>
      </PageHead>
      <form id="adm-log-filters" className={`adm-filters${showFilters ? ' is-open' : ''}`} role="search" aria-label="Filter the activity log" onSubmit={(e) => { e.preventDefault(); setFilters(draft); }}>
        {all && (
          <label className="sinc-field"><span className="sinc-field-label">Team member</span>
            <input className="sinc-input" placeholder="username" autoCapitalize="off" spellCheck={false} maxLength={60} value={draft.actor} onChange={(e) => set('actor')(e.target.value)} /></label>
        )}
        <label className="sinc-field"><span className="sinc-field-label">About member</span>
          <input className="sinc-input" placeholder="username" autoCapitalize="off" spellCheck={false} maxLength={60} value={draft.member} onChange={(e) => set('member')(e.target.value)} /></label>
        <SelectField label="Action" value={draft.action} onChange={set('action')}>
          <option value="">Any</option>
          {Object.entries(ACTION_NAME).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </SelectField>
        <SelectField label="Result" value={draft.result} onChange={set('result')}>
          <option value="">Any</option>
          {Object.entries(RESULT_NAME).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </SelectField>
        <label className="sinc-field"><span className="sinc-field-label">From</span><input type="date" className="sinc-input" value={draft.from} max={draft.to || undefined} onChange={(e) => set('from')(e.target.value)} /></label>
        <label className="sinc-field"><span className="sinc-field-label">To</span><input type="date" className="sinc-input" value={draft.to} min={draft.from || undefined} onChange={(e) => set('to')(e.target.value)} /></label>
        <div className="adm-filter-actions">
          <button type="submit" className="sinc-btn sinc-btn-secondary">Show</button>
          {filtered && <button type="button" className="sinc-btn sinc-btn-ghost" onClick={() => { setDraft(NO_FILTERS); setFilters(NO_FILTERS); }}>Clear</button>}
        </div>
      </form>

      {log.isPending ? <Loading rows={8} label="Loading the activity log" /> : log.isError ? <LoadError error={log.error} onRetry={() => log.refetch()} /> : entries.length === 0 ? (
        <Empty icon={History} title={filtered ? 'Nothing matches these filters' : 'Nothing here yet'}>{filtered ? 'Try a wider date range or fewer filters.' : 'Every action the team takes will be listed here.'}</Empty>
      ) : (
        <ol className="adm-list">
          {entries.map((e) => (
            <li key={e.id} className="adm-row adm-log-row">
              <time dateTime={e.created_at}>{formatDateTime(e.created_at)}</time>
              <div>
                <p className="adm-log-what">
                  <strong>{actionName(e.action)}</strong>
                  {e.target_username && e.target_username !== e.actor_username && <> <span>@{e.target_username}</span></>}
                  {typeof e.details.from === 'string' && typeof e.details.to === 'string' && <span className="adm-small">{e.details.from} to {e.details.to}</span>}
                </p>
                {e.reason && <p className="adm-log-reason">{e.reason}</p>}
                {e.result === 'refused' && typeof e.details.why === 'string' && <p className="adm-small">Not done: {REFUSED_WHY[e.details.why] ?? 'not allowed'}.</p>}
              </div>
              <p className="adm-small">{e.actor_username ? `@${e.actor_username}` : 'SINC'}{e.actor_role && `, ${ROLE_NAME[e.actor_role].toLowerCase()}`}</p>
              <Tag tone={RESULT_TONE[e.result]}>{RESULT_NAME[e.result]}</Tag>
            </li>
          ))}
        </ol>
      )}
      {log.hasNextPage && <button type="button" className="sinc-btn sinc-btn-secondary adm-more" disabled={log.isFetchingNextPage} onClick={() => log.fetchNextPage()}>{log.isFetchingNextPage ? 'Loading' : 'Show older'}</button>}
    </>
  );
}
