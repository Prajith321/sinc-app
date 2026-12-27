import { useQuery } from '@tanstack/react-query';
import { chatKeys, unreadConversationCount } from '@sinc/shared';
import { getChatClient } from '../services/chatClient';

/** The member's conversations. Every caller shares one request, kept current by the realtime inbox. */
export function useConversations(userId?: string | null) {
  const query = useQuery({
    queryKey: chatKeys.list(userId ?? ''),
    queryFn: () => getChatClient(userId!).conversations(),
    enabled: !!userId,
    refetchOnReconnect: 'always',
  });
  return {
    conversations: query.data ?? [],
    loading: query.isPending,
    failed: query.isError && !query.data,
    error: query.error,
    retry: query.refetch,
    unreadCount: unreadConversationCount(query.data ?? []),
  };
}
