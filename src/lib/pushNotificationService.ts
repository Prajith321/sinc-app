// SINC Platform — Web Push Notification Service
// Manages Service Worker registration, PushManager subscriptions,
// permission states, and secure server delivery triggers.

import { supabase, isSupabaseConfigured } from './supabase';

const SW_PATH = '/sw.js';
const SW_SCOPE = '/';

// Convert a base64url string to a Uint8Array for PushManager applicationServerKey
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  if (!base64String || typeof base64String !== 'string') {
    throw new Error('Invalid VAPID public key string');
  }
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array): boolean => {
  const bytes = a && new Uint8Array(a);
  return !!bytes && bytes.length === b.length && bytes.every((v, i) => v === b[i]);
};

// Check if browser supports modern Web Push APIs
export function isPushNotificationSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

// Reactive listeners for push subscription status changes
const pushListeners = new Set<() => void>();
export const subscribeToPushState = (fn: () => void): (() => boolean) => {
  pushListeners.add(fn);
  return () => pushListeners.delete(fn);
};

export const notifyPushStateChange = (): void => {
  pushListeners.forEach((fn) => {
    try {
      fn();
    } catch (e) {
      console.warn('[PushService] Listener error:', e);
    }
  });
};

export type PushSubscriptionStatus =
  | 'unsupported'
  | 'denied'
  | 'granted_subscribed'
  | 'granted_unsubscribed'
  | 'default';

/**
 * Returns the current push status:
 * 'unsupported' | 'denied' | 'granted_subscribed' | 'granted_unsubscribed' | 'default'
 */
export async function getPushSubscriptionState(): Promise<PushSubscriptionStatus> {
  if (!isPushNotificationSupported()) {
    return 'unsupported';
  }

  const permission = Notification.permission;
  if (permission === 'denied') {
    return 'denied';
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    if (!registration) {
      return permission === 'granted' ? 'granted_unsubscribed' : 'default';
    }

    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      return 'granted_subscribed';
    }

    return permission === 'granted' ? 'granted_unsubscribed' : 'default';
  } catch (err) {
    console.warn('[PushService] Error querying subscription state:', err);
    return permission === 'granted' ? 'granted_unsubscribed' : 'default';
  }
}

/**
 * Registers the SINC Service Worker without immediately prompting for permission.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushNotificationSupported()) return null;

  try {
    const registration = await navigator.serviceWorker.register(SW_PATH, {
      scope: SW_SCOPE
    });
    await navigator.serviceWorker.ready;
    return registration;
  } catch (err) {
    console.error('[PushService] Service worker registration failed:', err);
    return null;
  }
}

export interface SubscribeToPushResult {
  success: boolean;
  error?: string;
  status?: NotificationPermission;
  subscription?: PushSubscription;
}

/**
 * Requests push permission and subscribes the user device to Web Push.
 * Must only be called as a result of an explicit user interaction (e.g. Settings toggle).
 */
export async function subscribeToPush(userId: string): Promise<SubscribeToPushResult> {
  if (!userId) {
    return { success: false, error: 'User must be authenticated to subscribe' };
  }

  if (!isPushNotificationSupported()) {
    return { success: false, error: 'Web Push is not supported in this browser' };
  }

  // 1. Request notification permission explicitly
  let permission = Notification.permission;
  if (permission !== 'granted') {
    try {
      permission = await Notification.requestPermission();
    } catch (e: any) {
      return { success: false, error: 'Failed to request notification permission: ' + e?.message };
    }
  }

  if (permission !== 'granted') {
    notifyPushStateChange();
    return {
      success: false,
      status: permission,
      error: permission === 'denied'
        ? 'Notification permission was denied in your browser settings. Please enable notifications for SINC in site permissions.'
        : 'Notification permission was dismissed.'
    };
  }

  // 2. Ensure Service Worker is registered and active
  let registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (!registration) {
    const reg = await registerServiceWorker();
    if (reg) registration = reg;
  }
  await navigator.serviceWorker.ready;

  if (!registration) {
    return { success: false, error: 'Service worker registration unavailable' };
  }

  // 3. Resolve VAPID Public Key
  const rawVapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!rawVapidKey) {
    console.error('[PushService] NEXT_PUBLIC_VAPID_PUBLIC_KEY is missing');
    return { success: false, error: 'Notifications are not available right now.' };
  }

  let applicationServerKey: Uint8Array;
  try {
    applicationServerKey = urlBase64ToUint8Array(rawVapidKey);
  } catch (err) {
    return { success: false, error: 'Invalid VAPID public key configuration' };
  }

  // 4. Create or retrieve PushSubscription from PushManager
  let subscription: PushSubscription | null = null;
  try {
    subscription = await registration.pushManager.getSubscription();
    // Made with an earlier key: the push service would refuse everything we send to it.
    if (subscription && !sameKey(subscription.options.applicationServerKey, applicationServerKey)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey as any
      });
    }
  } catch (subErr: any) {
    console.warn('[PushService] PushManager.subscribe error:', subErr);
    return {
      success: false,
      error: 'Browser Push service subscription failed: ' + (subErr?.message || 'Permission denied by push service')
    };
  }

  if (!subscription) {
    return { success: false, error: 'Failed to obtain push subscription' };
  }

  // 5. Serialize subscription keys
  const rawP256dh = subscription.getKey('p256dh');
  const rawAuth = subscription.getKey('auth');

  const p256dh = rawP256dh
    ? btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(rawP256dh))))
    : '';
  const auth = rawAuth
    ? btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(rawAuth))))
    : '';

  // 6. Without this row the server has nowhere to send to, so a failure here is a failure of the whole step
  const { error: saveError } = await supabase.rpc('save_push_subscription', {
    p_endpoint: subscription.endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: navigator.userAgent
  });
  if (saveError) {
    console.error('[PushService] Subscription not saved:', saveError.message);
    await subscription.unsubscribe();
    return { success: false, error: 'Your browser could not be registered for notifications. Please try again.' };
  }

  notifyPushStateChange();
  return { success: true, subscription };
}

/**
 * Stops notifications in this browser: on request, and before signing out or deleting the account,
 * so the next person at this computer does not see them.
 */
export async function unsubscribeFromPush(userId: string | null | undefined): Promise<{ success: boolean; error?: string }> {
  if (!isPushNotificationSupported()) return { success: true };

  try {
    const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    const subscription = await registration?.pushManager.getSubscription();
    if (registration && subscription) {
      if (isSupabaseConfigured && userId) {
        const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint).eq('user_id', userId);
        // The browser still stops below; the server learns it from the push service at the next attempt.
        if (error) console.warn('[PushService] Subscription row not removed:', error.message);
      }
      await subscription.unsubscribe();
    }
    (await registration?.getNotifications())?.forEach((n) => n.close());
    notifyPushStateChange();
    return { success: true };
  } catch (err: any) {
    console.error('[PushService] Unsubscribe error:', err);
    return { success: false, error: err?.message };
  }
}

export interface PushEvent {
  type: string;
  /** One member, or everyone in a chat. */
  recipientId?: string;
  recipientIds?: string[];
  entityType?: string;
  entityId?: string;
  /** The exact record behind the push, e.g. a message id. */
  eventId?: string;
}

/**
 * Tells the server that something happened. It checks that this is true, decides who may be told and writes the text.
 * Answers how many browsers were reached, or null when the request failed.
 */
export async function sendPush(event: PushEvent): Promise<number | null> {
  const { data, error } = await supabase.functions.invoke('send-web-push', { body: event });
  if (error) {
    console.warn('[PushService] Push not sent:', error.message);
    return null;
  }
  return data.delivered;
}
