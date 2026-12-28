import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { showToastError } from '../../context/ToastContext';
import { forgetProfiles } from '../../lib/cachedRead';
import {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  subscribeToRealtimeNotifications
} from '../services/notificationService';

export interface NotificationActor {
  id: string;
  name?: string;
  username?: string;
  role?: string;
  avatarUrl?: string | null;
  avatar_url?: string | null;
}

export interface SincNotification {
  id: string;
  recipient_id?: string;
  actor_id?: string;
  type: string;
  title?: string;
  message?: string;
  entity_type?: string;
  entity_id?: string;
  is_read?: boolean;
  read?: boolean;
  created_at: string;
  actor?: NotificationActor;
  followRequestStatus?: 'accepted' | 'rejected' | 'pending' | null;
  [key: string]: any;
}

export interface UseNotificationsResult {
  notifications: SincNotification[];
  unreadCount: number;
  loading: boolean;
  markAsRead: (notificationId: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
}

const notificationsKey = (userId?: string | null) => ['notifications', userId];
const isUnread = (n: SincNotification) => !n.is_read && !n.read;
// A follow request without a stored notification stays unread until it is answered.
const isStored = (n: SincNotification) => !n.id.startsWith('fr-notif-');

/** Keeps the shared list current. Used once, at the top of the app. */
export function useLiveNotifications(currentUserId?: string | null): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!currentUserId) return;
    return subscribeToRealtimeNotifications(currentUserId, () => {
      forgetProfiles(); // an accepted request can open a private profile
      void queryClient.invalidateQueries({ queryKey: notificationsKey(currentUserId) });
    });
  }, [currentUserId, queryClient]);
}

/** The member's notifications: read once and shared by the badge, the header and the page. */
export function useNotifications(currentUserId?: string | null): UseNotificationsResult {
  const queryClient = useQueryClient();
  const key = notificationsKey(currentUserId);
  const { data: notifications = [], isLoading } = useQuery<SincNotification[]>({
    queryKey: key,
    queryFn: () => getNotifications(currentUserId!),
    enabled: Boolean(currentUserId),
    refetchOnWindowFocus: true
  });

  // Shown as read at once, and as unread again if that could not be saved.
  const markRead = async (which: (n: SincNotification) => boolean, save: () => Promise<void>) => {
    const ids = new Set(notifications.filter((n) => isUnread(n) && isStored(n) && which(n)).map((n) => n.id));
    if (ids.size === 0) return;
    const show = (is_read: boolean) =>
      queryClient.setQueryData<SincNotification[]>(key, (list) => list?.map((n) => (ids.has(n.id) ? { ...n, is_read } : n)));
    await queryClient.cancelQueries({ queryKey: key });
    show(true);
    try {
      await save();
    } catch (err) {
      console.warn('[useNotifications] Could not mark as read:', err);
      show(false);
      showToastError('Could not mark as read. Please try again.');
    }
  };

  return {
    notifications,
    unreadCount: notifications.filter(isUnread).length,
    loading: isLoading,
    markAsRead: (id) => markRead((n) => n.id === id, () => markNotificationAsRead(id, currentUserId!)),
    markAllAsRead: () => markRead(() => true, () => markAllNotificationsAsRead(currentUserId!))
  };
}
