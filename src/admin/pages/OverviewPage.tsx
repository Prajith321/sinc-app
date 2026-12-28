'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { useAdmin } from '../context';
import type { Dashboard, OpenOperation } from '../types';
import { ActionDialog, LoadError, Loading, PageHead } from '../ui';
import { age, formatDateTime, hoursSince, TYPE_NAME, WORK_NAME } from '../words';
import { NoAccess } from './NoAccess';

/** Every waiting report on one line from "just now" to the 24 hours in which SINC answers, and beyond. */
function DayLine({ reports }: { reports: NonNullable<Dashboard['reports']> }) {
  const hours = Array.from({ length: 24 }, () => 0);
  for (const r of reports.line) {
    const h = Math.floor(hoursSince(r.at));
    if (h < 24) hours[Math.max(0, h)] += 1;
  }
  const most = Math.max(4, ...hours);
  const oldest = reports.line[0];
  return (
    <section className={`adm-day${reports.late ? ' is-late' : ''}`} aria-labelledby="adm-day-title">
      <div className="adm-day-head">
        <div>
          <h2 id="adm-day-title">{reports.waiting === 0 ? 'No reports are waiting' : `${reports.waiting} ${reports.waiting === 1 ? 'report is' : 'reports are'} waiting`}</h2>
          <p>{oldest ? `${reports.late ? `${reports.late} waited more than 24 hours. ` : ''}The oldest is a ${TYPE_NAME[oldest.target_type].toLowerCase()} reported ${age(oldest.at)} ago.` : 'New reports from members appear here.'}</p>
        </div>
        {oldest && <Link className="sinc-btn sinc-btn-primary" href={`/admin/reports?tab=waiting&item=${oldest.target_type}.${oldest.target_id}`}>Open the oldest</Link>}
      </div>
      <div className="adm-day-line" aria-hidden>
        <div className="adm-day-hours">
          {hours.map((n, h) => <span key={h} style={{ height: n ? `${Math.max(12, (n / most) * 100)}%` : 0 }} />)}
        </div>
        <div className="adm-day-late"><strong>{reports.late}</strong></div>
        <span>just now</span><span>12 h</span><span>24 h</span><span>late</span>
      </div>
      {reports.owner > 0 && <Link className="adm-day-owner" href="/admin/reports?tab=owner">{reports.owner} {reports.owner === 1 ? 'is' : 'are'} waiting for an owner</Link>}
    </section>
  );
}

function Unfinished() {
  const queryClient = useQueryClient();
  const [again, setAgain] = useState<OpenOperation | null>(null);
  const work = useQuery({ queryKey: adminKey('open-operations'), queryFn: () => adminCall<OpenOperation[]>('open-operations', {}), refetchInterval: 60_000 });
  if (work.isError) return <LoadError error={work.error} onRetry={() => work.refetch()} />;
  if (!work.data?.length) return null;
  return (
    <section>
      <h2>Not finished</h2>
      <p className="adm-note">These decisions are saved, but a last step did not work. Run it again; nothing happens twice.</p>
      <ul className="adm-list">
        {work.data.map((w) => (
          <li key={w.id} className="adm-row adm-spread">
            <div>
              <strong>{WORK_NAME[w.kind]}{w.target_username ? `, @${w.target_username}` : ''}</strong>
              <p className="adm-small">{formatDateTime(w.created_at)}, tried {w.attempts === 1 ? 'once' : `${w.attempts} times`}{w.reason ? `. ${w.reason}` : ''}</p>
            </div>
            <button type="button" className="sinc-btn sinc-btn-secondary" onClick={() => setAgain(w)}>Run again</button>
          </li>
        ))}
      </ul>
      <ActionDialog open={again !== null} onClose={() => setAgain(null)} title="Run this step again" description={again ? `${WORK_NAME[again.kind]}${again.target_username ? `, @${again.target_username}` : ''}` : ''}
        confirm="Run again" call="run-operation" input={() => ({ p_id: again!.id })} success="Finished"
        onDone={() => void queryClient.invalidateQueries({ queryKey: adminKey(), predicate: (q) => q.queryKey[1] !== 'session' })} />
    </section>
  );
}

export function OverviewPage() {
  const { can } = useAdmin();
  useAdminTitle('Overview');
  const overview = useQuery({ queryKey: adminKey('dashboard'), queryFn: () => adminCall<Dashboard>('dashboard', {}), enabled: can('view_dashboard'), staleTime: 60_000 });
  if (!can('view_dashboard')) return <NoAccess />;
  if (overview.isPending) return <><PageHead title="Overview" /><Loading rows={5} label="Loading the overview" /></>;
  if (overview.isError) return <><PageHead title="Overview" /><LoadError error={overview.error} onRetry={() => overview.refetch()} /></>;
  const d = overview.data;
  const week: [string, number][] = [['New members', d.new_members], ['Members seen', d.active_members], ['Posts', d.posts]];
  return (
    <div className="adm-overview">
      <PageHead title="Overview" />
      {d.reports && <DayLine reports={d.reports} />}
      <Unfinished />
      <section>
        <h2>Last 7 days</h2>
        <dl className="adm-week">
          {week.map(([name, n]) => <div key={name}><dt>{name}</dt><dd>{n.toLocaleString()}</dd></div>)}
          <div><dt>Suspended now</dt><dd>{d.suspended.toLocaleString()}</dd></div>
        </dl>
      </section>
      <p><Link className="sinc-btn sinc-btn-secondary" href="/admin/members">Find a member</Link></p>
    </div>
  );
}
