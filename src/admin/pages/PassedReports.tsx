'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Flag } from 'lucide-react';
import { adminCall, adminKey } from '../api';
import type { PassedReport } from '../types';
import { Empty, LoadError, Loading, PageHead, Person, Tag } from '../ui';
import { formatDateTime, REASON_NAME } from '../words';

const STATE = { waiting: ['Waiting for a moderator', 'neutral'], owner: ['With an owner', 'brand'], completed: ['Decided', 'good'] } as const;

/** Support sees what they passed on and whether it was decided, not the reports themselves. */
export function PassedReports() {
  const passed = useQuery({ queryKey: adminKey('passed'), queryFn: () => adminCall<PassedReport[]>('passed-reports', {}) });
  return (
    <>
      <PageHead title="Passed on" intro="Members you passed to the moderators. To pass someone on, open them in Members." />
      {passed.isPending ? <Loading label="Loading" /> : passed.isError ? <LoadError error={passed.error} onRetry={() => passed.refetch()} /> : passed.data.length === 0 ? (
        <Empty icon={Flag} title="You have not passed anyone on">When a member writes about a problem with someone, find that person in Members and pass them to a moderator.</Empty>
      ) : (
        <ul className="adm-list">
          {passed.data.map((r) => (
            <li key={r.id} className="adm-row adm-stack">
              <div className="adm-spread">
                <Person username={r.person?.username ?? null} name={r.person?.name} avatarUrl={r.person?.avatar_url} />
                <Tag tone={STATE[r.state][1]}>{STATE[r.state][0]}</Tag>
              </div>
              <p className="adm-log-reason">{r.note}</p>
              <p className="adm-small">{REASON_NAME[r.reason]}, {formatDateTime(r.created_at)}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
