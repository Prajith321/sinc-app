'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { adminCall, adminKey } from '../api';
import { Bars, Columns, type Unit } from '../charts';
import { useAdmin } from '../context';
import type { RequestStatus, Reviewer } from '../types';
import { LoadError, Loading } from '../ui';
import { age, lasting, REQUEST_STATUS_NAME } from '../words';
import { useVerificationFigures } from './VerificationPage';

const list = (show: string) => `/admin/verification?show=${show}`;

/** The verified badge on the overview. Every figure opens the list it counts. */
export function VerificationSummary({ unit, per }: { unit: Unit; per: string }) {
  const { can } = useAdmin();
  const figures = useVerificationFigures();
  const team = useQuery({ queryKey: adminKey('verification-team'), queryFn: () => adminCall<Reviewer[]>('verification-team', {}), enabled: can('view_verification_team'), refetchInterval: 60_000 });
  const f = figures.data;
  if (figures.isPending) return <section><h2>Verification</h2><Loading rows={4} label="Loading the verification figures" /></section>;
  if (!f) return <section><h2>Verification</h2><LoadError error={figures.error} onRetry={() => figures.refetch()} /></section>;

  const share = f.members ? (f.verified / f.members) * 100 : 0;
  const waiting = f.status.pending + f.status.in_review;
  const tiles: [string, React.ReactNode, string, string?][] = [
    ['Pending', f.status.pending, 'pending'], ['Under review', f.status.in_review, 'in_review'], ['Needs information', f.status.needs_info, 'needs_info'], ['Declined', f.status.declined, 'declined'],
    ['New requests today', f.submitted.today, 'all', `${f.submitted.week} in 7 days, ${f.submitted.month} in 30`],
    ['Approved today', f.decided.approved.today, 'approved', `${f.decided.approved.week} in 7 days, ${f.decided.approved.month} in 30`],
    ['Declined today', f.decided.declined.today, 'declined', `${f.decided.declined.week} in 7 days, ${f.decided.declined.month} in 30`],
    ['Time to a decision', f.average_seconds === null ? 'None yet' : lasting(f.average_seconds), '', 'average, last 30 days'],
  ];
  const steps = f.over_time[unit];
  const worked = team.data?.map((t) => ({ id: t.person.id, name: `@${t.person.username}`, n: t.approved + t.declined, href: `/admin/activity?actor=${t.person.username}` })) ?? [];
  return (
    <section className="adm-verify" aria-labelledby="adm-verify-title">
      <div className="adm-day-head" style={{ margin: 0 }}>
        <div>
          <h2 id="adm-verify-title">Verification</h2>
          <p>{waiting ? `${waiting} ${waiting === 1 ? 'request waits' : 'requests wait'} for the team, the oldest for ${age(f.oldest_open_at!)}.` : 'No request is waiting for the team.'}</p>
        </div>
        <Link className="sinc-btn sinc-btn-secondary" href="/admin/verification">Open verification</Link>
      </div>
      <div>
        <div className="adm-share" role="img" aria-label={`${f.verified} of ${f.members} members are verified`}>
          {f.verified > 0 && <span className="is-verified" style={{ flex: `${f.verified} 0 4px` }} />}
          <span style={{ flex: `${f.members - f.verified} 0 0` }} />
        </div>
        <p className="adm-share-key">
          <span><Link href={list('approved')}><strong>{f.verified.toLocaleString()} verified</strong></Link>, {share > 0 && share < 0.1 ? 'less than 0.1' : share.toFixed(share === 0 || share === 100 ? 0 : 1)}% of {f.members.toLocaleString()} members</span>
          <span>{(f.members - f.verified).toLocaleString()} not verified</span>
        </p>
      </div>
      <dl className="adm-week">
        {tiles.map(([name, n, show, more]) => (
          <div key={name}><dt>{name}</dt><dd>{show ? <Link href={list(show)}>{n}<span className="adm-heard">, open the list</span></Link> : n}</dd>{more && <dd className="adm-small">{more}</dd>}</div>
        ))}
      </dl>
      <div className="adm-pair">
        <Columns key={`requests-${unit}`} title={`Requests ${per}`} unit={unit} one="request" many="requests" steps={steps.map((s) => ({ from: s.from, n: s.submitted }))} />
        <div>
          <h3>Requests by status</h3>
          <Bars rows={(Object.keys(REQUEST_STATUS_NAME) as RequestStatus[]).map((s) => ({ id: s, name: REQUEST_STATUS_NAME[s], n: f.status[s], href: list(s) }))} />
        </div>
        <Columns key={`approved-${unit}`} title={`Approved ${per}`} unit={unit} one="approved" many="approved" steps={steps.map((s) => ({ from: s.from, n: s.approved }))} />
        <Columns key={`declined-${unit}`} title={`Declined ${per}`} unit={unit} one="declined" many="declined" steps={steps.map((s) => ({ from: s.from, n: s.declined }))} />
      </div>
      {can('view_verification_team') && (
        <div>
          <h3>Decisions by reviewer, last 30 days</h3>
          {team.isError ? <LoadError error={team.error} onRetry={() => team.refetch()} /> : team.isPending ? <Loading rows={2} label="Loading the reviewers" /> : <Bars rows={worked} />}
        </div>
      )}
    </section>
  );
}
