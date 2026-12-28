'use client';

import React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CheckCircle2, Flag, Users } from 'lucide-react';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { useAdmin } from '../context';
import type { ReportLine, ReportList, ReportState } from '../types';
import { AgeMeter, Empty, LoadError, Loading, PageHead, Tag } from '../ui';
import { actionName, formatDateTime, REASON_NAME, STATE_NAME, TYPE_NAME } from '../words';
import { NoAccess } from './NoAccess';
import { PassedReports } from './PassedReports';
import { ReportDetail } from './ReportDetail';

const TABS: ReportState[] = ['waiting', 'owner', 'completed'];
const EMPTY: Record<ReportState, [string, string]> = {
  waiting: ['No reports are waiting', 'New reports from members appear here, oldest first.'],
  owner: ['Nothing is waiting for an owner', 'When a moderator asks an owner to decide, it appears here with their note.'],
  completed: ['No decisions yet', 'Reports that were decided stay here.'],
};
const keyOf = (r: { target_type: string; target_id: string }) => `${r.target_type}.${r.target_id}`;

export function ReportsPage() {
  const { can } = useAdmin();
  useAdminTitle('Reports');
  if (can('view_reports')) return <ReportQueue />;
  return can('view_passed_reports') ? <PassedReports /> : <NoAccess />;
}

function ReportQueue() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = TABS.find((t) => t === params.get('tab')) ?? 'waiting';
  const open = params.get('item');
  const list = useInfiniteQuery({
    queryKey: adminKey('reports', tab),
    initialPageParam: null as ReportLine | null,
    queryFn: ({ pageParam }) => adminCall<ReportList>('reports', { p_tab: tab, p_before: pageParam?.at ?? null, p_before_id: pageParam?.target_id ?? null }),
    getNextPageParam: (page) => (page.items.length === 50 ? page.items[49] : undefined),
    refetchInterval: 60_000,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0].counts;
  const href = (item: string | null, inTab = tab) => `${pathname}?${new URLSearchParams({ tab: inTab, ...(item && { item }) })}`;
  const [type, id] = open?.split('.') ?? [];

  /** After a decision the next waiting report opens, so a long queue can be worked through. */
  const next = () => {
    const at = items.findIndex((r) => keyOf(r) === open);
    const following = tab === 'completed' ? undefined : items[at + 1] ?? items[at - 1];
    router.replace(href(following ? keyOf(following) : null), { scroll: false });
  };

  return (
    <div className={`adm-reports${open ? ' has-open' : ''}`}>
      <div className="adm-reports-list">
        <PageHead title="Reports" intro={counts ? (counts.late ? `${counts.late} ${counts.late === 1 ? 'has' : 'have'} waited more than 24 hours.` : counts.waiting ? 'All waiting reports are less than 24 hours old.' : undefined) : undefined} />
        <nav className="adm-tabs" aria-label="Report lists">
          {TABS.map((t) => (
            <Link key={t} href={href(null, t)} scroll={false} aria-current={t === tab ? 'page' : undefined}>
              {STATE_NAME[t]}{t !== 'completed' && counts ? <span>{counts[t]}</span> : null}
            </Link>
          ))}
        </nav>
        {list.isPending ? <Loading rows={6} label="Loading reports" /> : list.isError ? <LoadError error={list.error} onRetry={() => list.refetch()} /> : items.length === 0 ? (
          <Empty icon={tab === 'waiting' ? CheckCircle2 : Flag} title={EMPTY[tab][0]}>{EMPTY[tab][1]}</Empty>
        ) : (
          <ul className="adm-list">
            {items.map((r) => (
              <li key={`${keyOf(r)}.${r.at}`}>
                <Link href={href(keyOf(r))} scroll={false} className="adm-row adm-report-row" aria-current={keyOf(r) === open ? 'true' : undefined}>
                  <span className="adm-report-top">
                    <strong>{TYPE_NAME[r.target_type]}</strong>
                    <span>{r.person ? `@${r.person.username}` : 'Deleted account'}</span>
                    {r.reports > 1 && <span className="adm-many"><Users size={14} aria-hidden /> {r.reports} reports</span>}
                  </span>
                  {r.excerpt && <span className="adm-excerpt">{r.excerpt}</span>}
                  <span className="adm-row-tags">
                    {r.reasons.map((reason) => <Tag key={reason}>{REASON_NAME[reason]}</Tag>)}
                    {r.from_team && <Tag tone="brand">From the team</Tag>}
                    {r.person?.on_team && <Tag tone="warn">On the team</Tag>}
                    {Boolean(r.earlier_actions) && <Tag tone="warn">{r.earlier_actions} earlier</Tag>}
                  </span>
                  {r.asked && <span className="adm-small">@{r.asked.by}: {r.asked.note}</span>}
                  {tab === 'completed'
                    ? <span className="adm-small">{(r.decisions ?? []).map(actionName).join(', ') || 'Decided'}{r.decided_by ? ` by @${r.decided_by}` : ''}, {formatDateTime(r.at)}</span>
                    : <AgeMeter since={r.at} />}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && <button type="button" className="sinc-btn sinc-btn-secondary adm-more" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? 'Loading' : 'Show more'}</button>}
      </div>
      <section className="adm-reports-detail" aria-label="Report">
        {open ? <ReportDetail key={open} type={type} id={id} back={href(null)} onDecided={next} /> : <p className="adm-pick">Choose a report to see it here.</p>}
      </section>
    </div>
  );
}
