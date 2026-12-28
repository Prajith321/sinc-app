'use client';

import React, { useDeferredValue, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, UserSearch } from 'lucide-react';
import { adminCall, adminKey } from '../api';
import { useAdminTitle } from '../Authenticator';
import { useAdmin } from '../context';
import type { MemberLine } from '../types';
import { Empty, LoadError, Loading, PageHead, Person, Tag } from '../ui';
import { formatDate } from '../words';
import { NoAccess } from './NoAccess';

const PAGE = 30;
// Kept in memory and not in the address: it can be someone's email.
const LAST_SEARCH = adminKey('member-search');

export function MembersPage() {
  const { can } = useAdmin();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState(() => queryClient.getQueryData<string>(LAST_SEARCH) ?? '');
  const query = useDeferredValue(search.trim());
  useAdminTitle('Members');
  const list = useInfiniteQuery({
    queryKey: adminKey('members', query),
    initialPageParam: null as MemberLine | null,
    queryFn: async ({ pageParam, signal }) => {
      // Waits until typing stops, so that not every letter is a search.
      if (query && !pageParam) await new Promise((resolve) => setTimeout(resolve, 250));
      signal.throwIfAborted();
      return adminCall<MemberLine[]>('members', { p_search: query, p_before: pageParam?.created_at ?? null, p_before_id: pageParam?.id ?? null });
    },
    getNextPageParam: (page) => (page.length === PAGE ? page[PAGE - 1] : undefined),
    placeholderData: keepPreviousData,
    enabled: can('search_members'),
  });
  if (!can('search_members')) return <NoAccess />;
  const members = list.data?.pages.flat() ?? [];

  return (
    <>
      <PageHead title="Members" />
      <form className="adm-search" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="sinc-field">
          <span className="sinc-field-label">{can('view_email') ? 'Username, name or complete email address' : 'Username or name'}</span>
          <input className="sinc-input" type="search" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={120} value={search}
            onChange={(e) => { setSearch(e.target.value); queryClient.setQueryData(LAST_SEARCH, e.target.value); }} />
        </label>
      </form>
      {list.isPending ? <Loading rows={8} label="Loading members" /> : list.isError ? <LoadError error={list.error} onRetry={() => list.refetch()} /> : members.length === 0 ? (
        <Empty icon={UserSearch} title="No member matches">{can('view_email') ? 'Check the spelling. An email address has to be complete.' : 'Check the spelling, or try a part of the name.'}</Empty>
      ) : (
        <>
          <h2>{query ? 'Matches' : 'Newest members'}</h2>
          <ul className="adm-list" aria-busy={list.isPlaceholderData}>
            {members.map((m) => (
              <li key={m.id}>
                <Link href={`/admin/members/${m.id}`} className="adm-row adm-member-row">
                  <Person username={m.username} name={m.name} avatarUrl={m.avatar_url} />
                  <span className="adm-row-tags">
                    {m.suspended && <Tag tone="bad">Suspended</Tag>}
                    {m.on_team && <Tag tone="brand">On the team</Tag>}
                  </span>
                  <span className="adm-small">Joined {formatDate(m.created_at)}</span>
                  <ChevronRight size={18} aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {list.hasNextPage && <button type="button" className="sinc-btn sinc-btn-secondary adm-more" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? 'Loading' : 'Show more'}</button>}
    </>
  );
}
