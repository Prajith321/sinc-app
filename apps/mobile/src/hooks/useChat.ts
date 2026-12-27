import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { onlineManager, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CHAT_PAGE_SIZE, chatErrorText, chatKeys, flattenHistory, unreadConversationCount, type ChatConversation } from '@sinc/shared';
import { getChatClient, type MobileChatClient } from '@/features/chat';
import { useAuth } from '@/providers/AuthProvider';
import { useToast } from '@/providers/ToastProvider';

/** Runs messaging while signed in: live inbox, presence, and catching up after sleep. Mount once. */
export function useMessagingSession() {
  const userId = useAuth().user?.id;
  useEffect(() => {
    if (!userId) return;
    const client = getChatClient(userId);
    client.setActive(AppState.currentState !== 'background');
    client.start();
    const app = AppState.addEventListener('change', (state) => {
      client.setActive(state === 'active');
      // The system may have cut the connection while the app was in the background.
      if (state === 'active') client.resync();
    });
    const offOnline = onlineManager.subscribe((online) => {
      if (!online) return;
      client.resync();
      client.retryOffline();
    });
    return () => {
      app.remove();
      offOnline();
      client.stop();
    };
  }, [userId]);
}

/** The signed-in member and their messaging client, for screens behind sign-in. */
export function useChat(): { me: string; client: MobileChatClient } {
  const me = useAuth().user?.id ?? '';
  return { me, client: getChatClient(me) };
}

export function useConversations() {
  const { me, client } = useChat();
  const query = useQuery({ queryKey: chatKeys.list(me), queryFn: client.conversations, enabled: !!me });
  return { query, conversations: query.data ?? [], unreadCount: unreadConversationCount(query.data ?? []) };
}

export function useConnection() {
  const { client } = useChat();
  return useSyncExternalStore(client.subscribe, client.getConnection);
}

/** The conversation from the list, or read on its own when it is not listed (new, archived or blocked). */
export function useConversation(id: string) {
  const { me, client } = useChat();
  const { query: list, conversations } = useConversations();
  const listed = conversations.find((c) => c.id === id);
  const query = useQuery({ queryKey: chatKeys.one(me, id), queryFn: () => client.conversation(id), enabled: !!me && !listed && !list.isPending });
  return { conversation: listed ?? query.data ?? undefined, failed: !listed && query.isError, error: query.error, missing: !listed && query.data === null, retry: query.refetch };
}

export function useHistory(id: string) {
  const { me, client } = useChat();
  const query = useInfiniteQuery({
    queryKey: chatKeys.history(me, id),
    queryFn: ({ pageParam }) => client.history(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.length < CHAT_PAGE_SIZE ? undefined : last[last.length - 1].created_at),
    // Live events keep an open chat current; reopening one checks for anything missed.
    staleTime: 0,
  });
  const messages = useMemo(() => flattenHistory(query.data), [query.data]);
  return { messages, query };
}

/** Messages still sending or that failed, for one conversation. */
export function useOutbox(conversationId: string) {
  const { client } = useChat();
  const all = useSyncExternalStore(client.subscribe, client.getOutbox);
  return useMemo(() => all.filter((o) => o.message.conversation_id === conversationId), [all, conversationId]);
}

export function useTyping(conversationId: string, enabled: boolean) {
  const { client } = useChat();
  const [typing, setTyping] = useState<string[]>([]);
  const topic = useRef<ReturnType<MobileChatClient['joinTyping']> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const joined = client.joinTyping(conversationId, setTyping);
    topic.current = joined;
    return () => {
      topic.current = null;
      setTyping([]);
      joined.leave();
    };
  }, [client, conversationId, enabled]);
  return {
    typing,
    onTyping: useCallback(() => topic.current?.typing(), []),
    onStopped: useCallback(() => topic.current?.stopped(), []),
    clear: useCallback((id: string) => topic.current?.clear(id), []),
  };
}

/** A temporary link to a private attachment. */
export function useAttachmentUrl(path: string) {
  const { me, client } = useChat();
  return useQuery({ queryKey: ['messaging', me, 'url', path], queryFn: () => client.attachmentUrl(path), enabled: !!path, staleTime: 50 * 60_000 });
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

/** Runs an action and tells the member if it fails. */
export function useAttempt() {
  const toast = useToast();
  return useCallback(
    (work: Promise<unknown>, done?: string) => void work.then(() => done && toast(done), (e) => toast(chatErrorText(e), 'error')),
    [toast],
  );
}

/** Pin, mute, archive or mark unread, with the failure shown. */
export function useConversationSettings() {
  const { client } = useChat();
  const attempt = useAttempt();
  return useCallback((c: ChatConversation, patch: Parameters<MobileChatClient['updateSettings']>[1], done?: string) => attempt(client.updateSettings(c.id, patch), done), [client, attempt]);
}
