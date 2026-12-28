import { supabase } from '@/lib/supabase';
import type { Author } from './api';

/** Finds the existing 1:1 conversation with `otherId`, or creates it. */
export async function getOrCreateDirectConversation(otherId: string): Promise<string> {
  // Server-side function: reuses an existing DM or creates one atomically (RLS blocks direct inserts).
  const { data, error } = await supabase.rpc('get_or_create_direct_conversation', { p_other_user_id: otherId });
  if (error) throw error;
  return data as string;
}

export interface DomainMessage {
  id: string;
  user_id: string;
  content: string;
  created_at: string;
  author: Author | null;
}

export async function fetchDomainMessages(domainId: string, channelId: string): Promise<DomainMessage[]> {
  const { data, error } = await supabase
    .from('domain_messages')
    .select('id, user_id, content, created_at, author:profiles!domain_messages_user_fkey(id, name, username, role, avatar_url)')
    .eq('domain_id', domainId)
    .eq('channel_id', channelId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as unknown as DomainMessage[];
}

export async function sendDomainMessage(domainId: string, channelId: string, userId: string, content: string): Promise<void> {
  const { error } = await supabase.from('domain_messages').insert({ domain_id: domainId, channel_id: channelId, user_id: userId, content });
  if (error) throw error;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  entity_type: string;
  entity_id: string | null;
  is_read: boolean;
  created_at: string;
  actor_id: string;
  actor?: Author | null;
}

export async function fetchNotifications(userId: string): Promise<NotificationItem[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('id, type, title, message, entity_type, entity_id, is_read, created_at, actor_id')
    .eq('recipient_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  const rows = (data ?? []) as NotificationItem[];
  // Who did it: one batched profile lookup, the same join the website does.
  const actorIds = [...new Set(rows.map((n) => n.actor_id).filter(Boolean))];
  const { data: actors } = actorIds.length ? await supabase.from('profiles').select('id, name, username, role, avatar_url').in('id', actorIds) : { data: [] };
  const byId = new Map(((actors ?? []) as Author[]).map((a) => [a.id, a]));
  return rows.map((n) => {
    const actor = byId.get(n.actor_id) ?? null;
    // The list already shows the member's name, so "@name sent you…" would say it twice.
    return { ...n, actor, message: actor ? n.message.replace(/^@\S+\s+/, '') : n.message };
  });
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  const { error } = await supabase.from('notifications').update({ is_read: true }).eq('recipient_id', userId).eq('is_read', false);
  if (error) throw error;
}

/** Unread notification count for the bell badge. */
export async function fetchUnreadNotificationCount(userId: string): Promise<number> {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('recipient_id', userId).eq('is_read', false);
  if (error) throw error;
  return count ?? 0;
}
