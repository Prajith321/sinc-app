'use client';

import React, { useDeferredValue, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CheckCircle2, UsersRound } from 'lucide-react';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { VERIFICATION_LISTS, type AdminCallInput } from '../calls';
import { useAdmin } from '../context';
import type { VerificationFigures, VerificationLine, VerificationList, VerificationNews } from '../types';
import { Empty, LoadError, Loading, PageHead, Person, SelectField, Tag } from '../ui';
import { age, formatDate, formatDateTime, lasting, REQUEST_STATUS_NAME, REQUEST_TONE, SOURCE_NAME } from '../words';
import { NoAccess } from './NoAccess';
import { VerificationDetail } from './VerificationDetail';

type List = (typeof VERIFICATION_LISTS)[number];
type Sort = AdminCallInput<'verification-requests'>['p_sort'];
const LIST_NAME: Record<List, string> = { open: 'To do', mine: 'Assigned to me', unassigned: 'Unassigned', ...REQUEST_STATUS_NAME, all: 'All' };
const SORT_NAME: Record<Sort, string> = { oldest: 'Oldest first', newest: 'Newest first', status: 'Status', assigned: 'Reviewer', decided: 'Last decided' };
const NEWS_NAME = { submitted: 'sent a request', assigned: 'was assigned to you', info_sent: 'answered your question' } as const;

export const myZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const useVerificationFigures = () => {
  const { can } = useAdmin();
  return useQuery({
    queryKey: adminKey('verification-figures'), queryFn: () => adminCall<VerificationFigures>('verification-figures', { p_zone: myZone() }),
    enabled: can('view_verification'), staleTime: 30_000, refetchInterval: 60_000,
  });
};
const countOf = (f: VerificationFigures, list: List) =>
  list === 'all' ? f.total : list === 'mine' || list === 'unassigned' ? f[list] : list === 'open' ? f.status.pending + f.status.in_review + f.status.needs_info : f.status[list];

/** What came in since the person last looked. The queue itself holds every request, whether or not this is read. */
function News({ href }: { href: (item: string) => string }) {
  const queryClient = useQueryClient();
  const news = useQuery({ queryKey: adminKey('verification-news'), queryFn: () => adminCall<VerificationNews>('verification-news', { p_seen: false }), refetchInterval: 60_000 });
  const [saving, setSaving] = useState(false);
  const items = news.data?.items.filter((n) => n.unread) ?? [];
  if (!items.length) return null;
  const read = async () => {
    setSaving(true);
    try {
      await adminCall('verification-news', { p_seen: true });
    } finally {
      setSaving(false);
      void queryClient.invalidateQueries({ queryKey: adminKey('verification-news') });
    }
  };
  return (
    <section className="adm-news" aria-labelledby="adm-news-title">
      <div className="adm-spread">
        <h2 id="adm-news-title">New for you</h2>
        <button type="button" className="sinc-btn sinc-btn-ghost" disabled={saving} onClick={() => void read()}>Mark as read</button>
      </div>
      <ul>
        {items.slice(0, 5).map((n) => <li key={n.id}><Link href={href(n.request_id)} scroll={false}>@{n.username}</Link> {NEWS_NAME[n.event]} <span className="adm-small">{age(n.at)} ago</span></li>)}
      </ul>
      {items.length > 5 && <p className="adm-small">And {items.length - 5} more in the list below.</p>}
    </section>
  );
}

function Row({ r, href, current }: { r: VerificationLine; href: string; current: boolean }) {
  return (
    <Link href={href} scroll={false} className="adm-row adm-request" aria-current={current ? 'true' : undefined}>
      <Person username={r.person.username} name={r.person.name} avatarUrl={r.person.avatar_url} />
      <span className="adm-row-tags">
        <Tag tone={REQUEST_TONE[r.status]}>{REQUEST_STATUS_NAME[r.status]}</Tag>
        {r.answered && <Tag tone="good">Answered</Tag>}
      </span>
      <span className="adm-request-fact"><span>Sent</span>{formatDate(r.submitted_at)}<small>{SOURCE_NAME[r.source]}</small></span>
      <span className="adm-request-fact"><span>Reviewer</span>{r.assigned_to ? (r.mine ? 'You' : `@${r.assigned_to}`) : 'Nobody yet'}<small>Changed {age(r.updated_at)} ago</small></span>
      <span className="adm-request-fact"><span>Profile</span>{r.completion}% complete<small>Joined {formatDate(r.account_created_at)}</small></span>
    </Link>
  );
}

export function VerificationPage() {
  const { can } = useAdmin();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  useAdminTitle('Verification');
  const show = params.get('show') ?? 'open';
  const reviewer = show.match(/^to:([\w.]{1,60})$/)?.[1];
  const list: List | `to:${string}` = reviewer ? `to:${reviewer}` : VERIFICATION_LISTS.find((l) => l === show) ?? 'open';
  const sort = (Object.keys(SORT_NAME) as Sort[]).find((s) => s === params.get('sort')) ?? (list === 'approved' || list === 'declined' || list === 'revoked' ? 'decided' : 'oldest');
  const page = Math.max(1, Math.min(10_000, Math.trunc(Number(params.get('page'))) || 1));
  const open = params.get('item');
  // Not in the address, as in the member search.
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim());
  const figures = useVerificationFigures();
  const requests = useQuery({
    queryKey: adminKey('verification-requests', list, sort, page, query),
    queryFn: async ({ signal }) => {
      if (query) await new Promise((resolve) => setTimeout(resolve, 250)); // not every letter is a search
      signal.throwIfAborted();
      return adminCall<VerificationList>('verification-requests', { p_filter: list, p_search: query, p_sort: sort, p_page: page });
    },
    enabled: can('view_verification'), placeholderData: keepPreviousData, refetchInterval: 60_000,
  });
  if (!can('view_verification')) return <NoAccess />;

  const href = (change: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(change)) if (value === null) next.delete(key); else next.set(key, value);
    return `${pathname}${next.size ? `?${next}` : ''}`;
  };
  const f = figures.data;
  const data = requests.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const waiting = f ? f.status.pending + f.status.in_review : 0;

  return (
    <>
      <PageHead title="Verification" intro={!f ? undefined : waiting ? `${waiting} ${waiting === 1 ? 'request waits' : 'requests wait'} for the team, the oldest for ${age(f.oldest_open_at!)}.` : 'Every request has been answered.'}>
        {can('view_verification_team') && <Link className="sinc-btn sinc-btn-secondary" href="/admin/verification/team"><UsersRound size={16} aria-hidden /> Reviewers and settings</Link>}
      </PageHead>
      <News href={(item) => href({ item })} />
      {f && (
        <dl className="adm-week adm-verify-figures">
          <div><dt>Verified members</dt><dd><Link href={href({ show: 'approved', page: null, item: null })}>{f.verified.toLocaleString()}</Link></dd><dd className="adm-small">of {f.members.toLocaleString()}</dd></div>
          <div><dt>New requests today</dt><dd>{f.submitted.today.toLocaleString()}</dd><dd className="adm-small">{f.submitted.week.toLocaleString()} in 7 days, {f.submitted.month.toLocaleString()} in 30</dd></div>
          <div><dt>Decided today</dt><dd>{(f.decided.approved.today + f.decided.declined.today).toLocaleString()}</dd><dd className="adm-small">{f.decided.approved.today} approved, {f.decided.declined.today} declined</dd></div>
          <div><dt>Time to a decision</dt><dd>{f.average_seconds === null ? 'None yet' : lasting(f.average_seconds)}</dd><dd className="adm-small">average, last 30 days</dd></div>
        </dl>
      )}
      <nav className="adm-lists" aria-label="Lists of requests">
        {VERIFICATION_LISTS.map((l) => (
          <Link key={l} href={href({ show: l, page: null, item: null, sort: null })} scroll={false} aria-current={l === list ? 'page' : undefined}>
            {LIST_NAME[l]}{f && <span>{countOf(f, l).toLocaleString()}</span>}
          </Link>
        ))}
        {reviewer && <Link href={href({ show: `to:${reviewer}` })} scroll={false} aria-current="page">With @{reviewer}</Link>}
      </nav>
      <div className={`adm-reports adm-requests${open ? ' has-open' : ''}`}>
        <div className="adm-reports-list">
          <form className="adm-request-tools" role="search" onSubmit={(e) => e.preventDefault()}>
            <label className="sinc-field">
              <span className="sinc-field-label">Username or name</span>
              <input className="sinc-input" type="search" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={80} value={search}
                onChange={(e) => { setSearch(e.target.value); if (page > 1) router.replace(href({ page: null }), { scroll: false }); }} />
            </label>
            <SelectField label="Order" value={sort} onChange={(s) => router.replace(href({ sort: s, page: null }), { scroll: false })}>
              {Object.entries(SORT_NAME).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </SelectField>
          </form>
          {requests.isPending ? <Loading rows={6} label="Loading requests" /> : !data ? <LoadError error={requests.error} onRetry={() => requests.refetch()} /> : data.items.length === 0 ? (
            query ? <Empty icon={BadgeCheck} title="No request matches">Check the spelling, or look in the list &ldquo;All&rdquo;.</Empty>
              : page > 1 ? <Empty icon={BadgeCheck} title="This page is empty"><Link href={href({ page: null })}>Go to the first page</Link></Empty>
                : list === 'open' ? <Empty icon={CheckCircle2} title="Nothing to do">New requests from members appear here, oldest first.</Empty>
                  : <Empty icon={BadgeCheck} title="Nothing in this list" />
          ) : (
            <>
              {requests.isError && <p className="adm-note" role="alert">The list could not be refreshed. It shows what was loaded {formatDateTime(new Date(requests.dataUpdatedAt).toISOString())}.</p>}
              <ul className="adm-list" aria-busy={requests.isPlaceholderData}>
                {data.items.map((r) => <li key={r.id}><Row r={r} href={href({ item: r.id })} current={r.id === open} /></li>)}
              </ul>
              {pages > 1 && (
                <nav className="adm-pages" aria-label="Pages">
                  {page > 1 ? <Link className="sinc-btn sinc-btn-secondary" href={href({ page: String(page - 1), item: null })}>Previous</Link> : <span />}
                  <span className="adm-small">{(page - 1) * data.page_size + 1} to {(page - 1) * data.page_size + data.items.length} of {data.total.toLocaleString()}</span>
                  {page < pages ? <Link className="sinc-btn sinc-btn-secondary" href={href({ page: String(page + 1), item: null })}>Next</Link> : <span />}
                </nav>
              )}
            </>
          )}
        </div>
        {open && (
          <section className="adm-reports-detail" aria-label="Request">
            <VerificationDetail key={open} id={open} back={href({ item: null })} other={(item) => href({ item })} />
          </section>
        )}
      </div>
    </>
  );
}
