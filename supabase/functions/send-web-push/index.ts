// Supabase Edge Function: send-web-push
//
// Sends browser notifications (RFC 8030 / RFC 8292). The caller only says what happened; the database function
// push_to_send checks that it really did a moment ago, picks who may be told, writes the text and makes sure
// each event is sent once. Text and addresses in the request are ignored.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import webpush from 'npm:web-push@3.6.7';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const MAX_GROUP = 50; // Members in a group chat, as in the database
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The push services of the browser makers. The database has the same list; a request never goes anywhere else.
const PUSH_HOST = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

interface Subscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const isPushService = (endpoint: string) => {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && PUSH_HOST.test(url.hostname);
  } catch {
    return false;
  }
};

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') || '';
    const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') || '';
    // Contact for push services (RFC 8292): a mailto: or https: URL. Set as a function secret; no invented default.
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || '';
    if (!supabaseUrl || !serviceKey || !vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
      console.error('[send-web-push] A function secret is missing');
      return json(500, { error: 'Push notifications are not configured' });
    }

    const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
    if (!token) return json(401, { error: 'Missing Authorization header' });
    const admin = createClient(supabaseUrl, serviceKey);
    const { data: { user }, error: authError } = await admin.auth.getUser(token);
    if (authError || !user) return json(401, { error: 'Unauthorized: Invalid authentication token' });

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return json(400, { error: 'A JSON body is required' });
    // A message to a group names everyone at once; every other notification has one recipient.
    const isGroup = Array.isArray(body.recipientIds);
    const recipients: unknown[] = isGroup ? [...new Set(body.recipientIds)] : [body.recipientId];
    if (isGroup && (body.type !== 'message' || body.recipientIds.length > MAX_GROUP)) {
      return json(400, { error: `recipientIds is for messages, with at most ${MAX_GROUP} members` });
    }
    if (!recipients.length || recipients.some((id) => typeof id !== 'string' || !UUID.test(id))) {
      return json(400, { error: 'recipientId is required' });
    }
    if (typeof body.type !== 'string') return json(400, { error: 'type is required' });

    const { data: plan, error } = await admin.rpc('push_to_send', {
      p_actor: user.id,
      p_type: body.type,
      p_entity_id: typeof body.entityId === 'string' ? body.entityId : null,
      p_event_id: typeof body.eventId === 'string' ? body.eventId : null,
      p_recipients: recipients
    });
    if (error) {
      console.error('[send-web-push] push_to_send failed:', error.message);
      return json(500, { error: 'The notification could not be sent' });
    }
    if (plan.refused) return json(403, { error: plan.refused });

    const subscriptions = (plan.subscriptions as Subscription[]).filter((s) => isPushService(s.endpoint));
    // Nobody to tell is a normal outcome: switched off, muted, sent already, or no browser signed up.
    if (!subscriptions.length) return json(200, { success: true, delivered: 0 });

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const payload = JSON.stringify({
      title: plan.title,
      body: plan.body,
      icon: '/brand/icon-192.png',
      badge: '/brand/favicon-48.png',
      data: { url: plan.url }
    });

    const gone: string[] = [];
    const results = await Promise.all(subscriptions.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { timeout: 10_000 });
        return true;
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode;
        // The browser removed this subscription.
        if (status === 404 || status === 410) gone.push(s.id);
        else console.warn('[send-web-push] Delivery failed:', s.id, status);
        return false;
      }
    }));
    if (gone.length) {
      const { error: cleanupError } = await admin.from('push_subscriptions').update({ is_active: false }).in('id', gone);
      if (cleanupError) console.warn('[send-web-push] Old subscriptions were not switched off:', cleanupError.message);
    }
    return json(200, { success: true, delivered: results.filter(Boolean).length });
  } catch (error) {
    console.error('[send-web-push] Unhandled exception:', error);
    return json(500, { error: 'The notification could not be sent' });
  }
});
