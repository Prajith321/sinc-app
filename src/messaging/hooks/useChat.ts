import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CHAT_PAGE_SIZE, chatKeys, flattenHistory, type ChatConversation, type OutboxItem } from '@sinc/shared';
import { getChatClient } from '../services/chatClient';

/** Runs messaging for the signed-in member: live inbox, presence, and catching up after sleep. Mount once. */
export function useMessagingSession(userId?: string | null) {
  useEffect(() => {
    if (!userId) return;
    const client = getChatClient(userId);
    const visibility = () => client.setActive(document.visibilityState === 'visible');
    const online = () => {
      client.resync();
      client.retryOffline();
    };
    visibility();
    client.start();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', online);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', online);
      client.stop();
    };
  }, [userId]);
}

export const useConnection = (userId: string) => {
  const client = getChatClient(userId);
  return useSyncExternalStore(client.subscribe, client.getConnection, () => 'connecting' as const);
};

/** The conversation from the list, or read on its own when it is not listed (new, archived or blocked). */
export function useConversation(userId: string, id: string, list: ChatConversation[]) {
  const listed = list.find((c) => c.id === id);
  const query = useQuery({
    queryKey: chatKeys.one(userId, id),
    queryFn: () => getChatClient(userId).conversation(id),
    enabled: !listed,
  });
  return { conversation: listed ?? query.data ?? undefined, loading: !listed && query.isPending, missing: !listed && query.data === null, failed: !listed && query.isError, retry: query.refetch };
}

export function useHistory(userId: string, id: string) {
  const query = useInfiniteQuery({
    queryKey: chatKeys.history(userId, id),
    queryFn: ({ pageParam }) => getChatClient(userId).history(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.length < CHAT_PAGE_SIZE ? undefined : last[last.length - 1].created_at),
    // Live events keep an open chat current; reopening one checks for anything missed.
    staleTime: 0,
  });
  const messages = useMemo(() => flattenHistory(query.data), [query.data]);
  return { messages, query };
}

const NO_ITEMS: readonly OutboxItem<File>[] = [];

/** Messages still sending or that failed, for one conversation. */
export function useOutbox(userId: string, conversationId: string) {
  const client = getChatClient(userId);
  const all = useSyncExternalStore(client.subscribe, client.getOutbox, () => NO_ITEMS);
  return useMemo(() => all.filter((o) => o.message.conversation_id === conversationId), [all, conversationId]);
}

export function useTyping(userId: string, conversationId: string, enabled: boolean) {
  const [typing, setTyping] = useState<string[]>([]);
  const topic = useRef<ReturnType<ReturnType<typeof getChatClient>['joinTyping']> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const joined = getChatClient(userId).joinTyping(conversationId, setTyping);
    topic.current = joined;
    return () => {
      topic.current = null;
      setTyping([]);
      joined.leave();
    };
  }, [userId, conversationId, enabled]);
  return {
    typing,
    onTyping: useCallback(() => topic.current?.typing(), []),
    onStopped: useCallback(() => topic.current?.stopped(), []),
    clear: useCallback((id: string) => topic.current?.clear(id), []),
  };
}

/** A temporary link to a private attachment. */
export function useAttachmentUrl(userId: string, path: string | undefined) {
  return useQuery({
    queryKey: ['messaging', userId, 'url', path],
    queryFn: () => getChatClient(userId).attachmentUrl(path!),
    enabled: !!path,
    staleTime: 50 * 60_000,
  });
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}
