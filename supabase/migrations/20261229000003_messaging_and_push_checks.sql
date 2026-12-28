-- Messaging, notification and push fixes from the December 2026 security review.

-- ── Messages ────────────────────────────────────────────────────────────────

create or replace function public.messages_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
begin
  -- The server decides the order; a client clock must not.
  if auth.uid() is not null then
    new.created_at := clock_timestamp();
  end if;
  if new.reply_to_id is not null and not exists (
    select 1 from public.messages r
    where r.id = new.reply_to_id and r.conversation_id = new.conversation_id and r.kind = 'text'
      and not app_private.blocked(new.sender_id, r.sender_id)
  ) then
    raise exception 'The message you are replying to is not in this conversation' using errcode = '22023';
  end if;
  if jsonb_typeof(new.attachments) <> 'array' or jsonb_array_length(new.attachments) > 10 then
    raise exception 'A message can have up to 10 attachments' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(new.attachments) loop
    -- The apps read these as text; a list or an object here would stop the chat from opening for everyone in it.
    if jsonb_typeof(v_item) is distinct from 'object'
      or jsonb_typeof(v_item -> 'path') is distinct from 'string'
      or jsonb_typeof(v_item -> 'name') is distinct from 'string'
      or jsonb_typeof(v_item -> 'mime') is distinct from 'string'
      or jsonb_typeof(v_item -> 'size') is distinct from 'number'
      or coalesce(jsonb_typeof(v_item -> 'width'), 'null') not in ('number', 'null')
      or coalesce(jsonb_typeof(v_item -> 'height'), 'null') not in ('number', 'null')
      or v_item ->> 'path' not like new.conversation_id::text || '/' || new.sender_id::text || '/%'
      or char_length(v_item ->> 'name') not between 1 and 255
      or v_item ->> 'mime' = ''
      or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-attachments' and o.name = v_item ->> 'path')
    then
      raise exception 'An attachment is missing or not valid' using errcode = '22023';
    end if;
  end loop;
  return new;
end $$;

/* A message as one member may see it: without a quote or a reaction from someone blocked. */
drop function public.chat_message_json(public.messages);
create function public.chat_message_json(m public.messages, _viewer uuid default auth.uid())
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id,
    'client_id', m.client_id,
    'conversation_id', m.conversation_id,
    'sender_id', m.sender_id,
    'sender', (select jsonb_build_object('id', p.id, 'name', p.name, 'username', p.username, 'avatar_url', p.avatar_url)
               from public.profiles p where p.id = m.sender_id),
    'kind', m.kind,
    'content', m.content,
    'attachments', m.attachments,
    'forwarded', m.forwarded,
    'created_at', m.created_at,
    'edited_at', m.edited_at,
    'deleted_at', m.deleted_at,
    'reply_to', (select jsonb_build_object('id', r.id, 'sender_id', r.sender_id, 'content', left(r.content, 300),
                   'attachments', r.attachments, 'deleted_at', r.deleted_at, 'created_at', r.created_at)
                 from public.messages r where r.id = m.reply_to_id and not app_private.blocked(_viewer, r.sender_id)),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'emoji', x.emoji) order by x.created_at)
                 from public.message_reactions x where x.message_id = m.id and not app_private.blocked(_viewer, x.user_id)), '[]'::jsonb)
  );
$$;
revoke execute on function public.chat_message_json(public.messages, uuid) from public, anon, authenticated;

/* Sends a message to each member as that member may see it. */
create function app_private.send_message_event(_event text, m public.messages)
returns void language sql security definer set search_path = '' as $$
  select realtime.send(jsonb_build_object('message', public.chat_message_json(m, cm.user_id)), _event, 'inbox:' || cm.user_id::text, true)
  from public.conversation_members cm
  where cm.conversation_id = m.conversation_id
    and (cm.user_id = m.sender_id or not app_private.blocked(cm.user_id, m.sender_id));
$$;

create or replace function public.messages_after_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set last_message_id = new.id, updated_at = new.created_at where id = new.conversation_id;
  if new.kind = 'text' then
    update public.conversation_members set last_read_at = new.created_at, last_delivered_at = new.created_at
    where conversation_id = new.conversation_id and user_id = new.sender_id;
    -- New activity brings an archived chat back, unless its owner also muted it.
    update public.conversation_settings set archived_at = null, updated_at = now()
    where conversation_id = new.conversation_id and archived_at is not null
      and (user_id = new.sender_id or muted_until is null or muted_until < now());
  end if;
  perform app_private.send_message_event('message', new);
  return null;
end $$;

create or replace function public.messages_after_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.send_message_event('message_updated', new);
  return null;
end $$;

-- Runs for changes made by an administrator too, who is neither of the two members.
create or replace function public.notify_conversation(_conversation_id uuid, _event text, _payload jsonb, _actor uuid)
returns void language sql security definer set search_path = '' as $$
  select realtime.send(_payload, _event, 'inbox:' || cm.user_id::text, true)
  from public.conversation_members cm
  where cm.conversation_id = _conversation_id
    and (_actor is null or cm.user_id = _actor or not app_private.blocked(cm.user_id, _actor));
$$;

/* "Typing…" goes to the inbox of each current member. The shared topic it used before kept working for someone who had
   left or been removed until their connection was renewed, and let a member type in another member's name. */
create function public.send_typing(p_conversation_id uuid, p_typing boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_send_to_conversation(p_conversation_id) then
    raise exception 'You are not in this conversation' using errcode = '42501';
  end if;
  perform public.notify_conversation(p_conversation_id, 'typing', jsonb_build_object(
    'conversation_id', p_conversation_id, 'user_id', auth.uid(), 'typing', coalesce(p_typing, false)), auth.uid());
end $$;
revoke execute on function public.send_typing(uuid, boolean) from public, anon;
grant execute on function public.send_typing(uuid, boolean) to authenticated;

create or replace function public.can_use_chat_topic(_topic text, _write boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  -- Members only listen, and only to their own inbox. The database is the only sender.
  select coalesce(not _write and _topic = 'inbox:' || auth.uid()::text, false);
$$;

-- ── Groups ──────────────────────────────────────────────────────────────────
-- Each of these takes the lock first and checks who is an admin after it, so a member whose admin role is being
-- taken away at the same moment cannot still use it.

create function app_private.lock_group(_conversation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.conversations where id = _conversation_id and type = 'group' for update;
end $$;

create or replace function public.add_group_members(p_conversation_id uuid, p_member_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_added uuid[];
begin
  perform app_private.lock_group(p_conversation_id);
  perform public.assert_group_admin(p_conversation_id);
  select array_agg(p.id) into v_added from public.profiles p
  where p.id = any (p_member_ids) and not app_private.blocked(auth.uid(), p.id)
    and not app_private.is_member(p_conversation_id, p.id);
  if v_added is null then return 0; end if;
  if (select count(*) from public.conversation_members where conversation_id = p_conversation_id) + array_length(v_added, 1) > 50 then
    raise exception 'A group can have up to 50 people' using errcode = '22023';
  end if;
  insert into public.conversation_members (conversation_id, user_id) select p_conversation_id, unnest(v_added);
  perform public.post_group_event(p_conversation_id, left((select name from public.profiles where id = auth.uid()) || ' added '
    || (select string_agg(name, ', ' order by name) from public.profiles where id = any (v_added)), 500));
  return array_length(v_added, 1);
end $$;

create or replace function public.remove_group_member(p_conversation_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_leaving boolean := p_user_id = auth.uid();
begin
  perform app_private.lock_group(p_conversation_id);
  if not coalesce(v_leaving, false) then
    perform public.assert_group_admin(p_conversation_id);
  end if;
  if not app_private.is_member(p_conversation_id, p_user_id)
    or not exists (select 1 from public.conversations where id = p_conversation_id and type = 'group') then
    raise exception 'That person is not in this group' using errcode = '42501';
  end if;
  perform public.post_group_event(p_conversation_id, (select name from public.profiles where id = auth.uid())
    || case when v_leaving then ' left the group' else ' removed ' || (select name from public.profiles where id = p_user_id) end);
  delete from public.conversation_members where conversation_id = p_conversation_id and user_id = p_user_id;
  delete from public.conversation_settings where conversation_id = p_conversation_id and user_id = p_user_id;
  if not exists (select 1 from public.conversation_members where conversation_id = p_conversation_id and role = 'admin') then
    update public.conversation_members set role = 'admin'
    where id = (select id from public.conversation_members where conversation_id = p_conversation_id order by created_at, id limit 1);
  end if;
end $$;

create or replace function public.rename_group(p_conversation_id uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.lock_group(p_conversation_id);
  perform public.assert_group_admin(p_conversation_id);
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Give the group a name of up to 80 characters' using errcode = '22023';
  end if;
  update public.conversations set name = btrim(p_name) where id = p_conversation_id;
  perform public.post_group_event(p_conversation_id, (select name from public.profiles where id = auth.uid()) || ' renamed the group to ' || btrim(p_name));
  perform public.notify_conversation(p_conversation_id, 'conversation', jsonb_build_object('conversation_id', p_conversation_id), null);
end $$;

create or replace function public.set_group_admin(p_conversation_id uuid, p_user_id uuid, p_admin boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_admin is null then
    raise exception 'Say whether this person should be an admin' using errcode = '22023';
  end if;
  perform app_private.lock_group(p_conversation_id);
  perform public.assert_group_admin(p_conversation_id);
  if not p_admin and not exists (
    select 1 from public.conversation_members where conversation_id = p_conversation_id and role = 'admin' and user_id <> p_user_id
  ) then
    raise exception 'A group needs at least one admin' using errcode = '22023';
  end if;
  update public.conversation_members set role = case when p_admin then 'admin' else 'member' end
  where conversation_id = p_conversation_id and user_id = p_user_id;
end $$;

-- ── Notifications ───────────────────────────────────────────────────────────

/* Whether the event a member wants to tell another about really happened. Each type names one kind of record. */
create or replace function public.is_valid_notification_event(p_actor_id uuid, p_recipient_id uuid, p_type text, p_entity_type text, p_entity_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app_private.may_ask_about(p_actor_id)
    and p_actor_id <> p_recipient_id and p_entity_id is not null
    and not app_private.blocked(p_actor_id, p_recipient_id)
    and case p_type || ' ' || p_entity_type
      when 'follow_request follow_request' then exists (
        select 1 from public.follow_requests f
        where f.id::text = p_entity_id and f.follower_user_id = p_actor_id and f.following_user_id = p_recipient_id and f.status = 'pending')
      when 'follow_accepted user' then p_entity_id = p_actor_id::text and app_private.follows(p_recipient_id, p_actor_id)
      when 'post_like post' then exists (
        select 1 from public.post_likes l join public.posts p on p.id = l.post_id
        where l.post_id::text = p_entity_id and l.user_id = p_actor_id and p.user_id = p_recipient_id)
      when 'post_comment post' then exists (
        select 1 from public.post_comments c join public.posts p on p.id = c.post_id
        where c.post_id::text = p_entity_id and c.user_id = p_actor_id and p.user_id = p_recipient_id)
      when 'post_share post' then exists (
        select 1 from public.post_shares s
        where s.post_id::text = p_entity_id and s.sender_id = p_actor_id and s.recipient_id = p_recipient_id)
      else false
    end;
$$;
revoke execute on function public.is_valid_notification_event(uuid, uuid, text, text, text) from public, anon;

/* The title and text of a notification, written here so a member cannot put their own words in it. */
create function app_private.notification_text(p_actor uuid, p_type text, p_entity_id text)
returns table (title text, message text) language sql stable security definer set search_path = '' as $$
  select t.title, t.message
  from (select '@' || p.username as actor from public.profiles p where p.id = p_actor) a
  cross join lateral (values
    ('follow_request', 'Follow Request', a.actor || ' sent you a follow request.'),
    ('follow_accepted', 'Follow Accepted', a.actor || ' accepted your follow request.'),
    ('post_like', 'Post Liked', 'liked your post'),
    ('post_share', 'Post Shared', 'shared a post with you'),
    ('post_comment', 'New Comment', (
      select 'commented: "' || left(c.content, 30) || case when char_length(c.content) > 30 then '...' else '' end || '"'
      from public.post_comments c where p_type = 'post_comment' and c.post_id::text = p_entity_id and c.user_id = p_actor
      order by c.created_at desc limit 1))
  ) t(type, title, message)
  where t.type = p_type;
$$;

create function app_private.notifications_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  -- One unread notification for each event is enough.
  if exists (
    select 1 from public.notifications n
    where n.recipient_id = new.recipient_id and n.actor_id = new.actor_id and n.type = new.type
      and n.entity_id is not distinct from new.entity_id and not n.is_read
  ) then
    return null;
  end if;
  new.created_at := now();
  new.is_read := false;
  select t.title, t.message into new.title, new.message from app_private.notification_text(new.actor_id, new.type, new.entity_id) t;
  return new;
end $$;
create trigger notifications_before_insert before insert on public.notifications
  for each row execute function app_private.notifications_before_insert();

-- ── Push ────────────────────────────────────────────────────────────────────

-- The server sends a request to this address, so it may only be a browser maker's push service.
alter table public.push_subscriptions add constraint push_subscriptions_endpoint_host check (
  char_length(endpoint) <= 2000
  and endpoint ~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)/'
);

/* Saves this browser's subscription for the signed-in member. A browser has one subscription, so on a shared computer
   it moves to whoever signed in last; only the browser itself knows the keys that prove it is the same one. */
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  delete from public.push_subscriptions
  where endpoint = p_endpoint and user_id <> auth.uid() and p256dh = p_p256dh and auth = p_auth;
  insert into public.push_subscriptions as s (user_id, endpoint, p256dh, auth, user_agent, is_active)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 500), true)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, is_active = true, updated_at = now()
    where s.user_id = auth.uid();
  if not found then raise exception 'This browser is registered to another account' using errcode = '42501'; end if;
end $$;
revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

/* One line of text for a message. Keep in step with messageText() in packages/shared/src/messaging/model.ts. */
create function app_private.message_text(m public.messages)
returns text language sql stable set search_path = '' as $$
  select left(case
    when m.content like '{"type":"shared_post"%' then 'Shared a post'
    when btrim(m.content) <> '' then btrim(regexp_replace(m.content, '\s+', ' ', 'g'))
    when a.total = 1 then case when a.photos = 1 then 'Photo' when a.videos = 1 then 'Video' else m.attachments -> 0 ->> 'name' end
    when a.photos = a.total then a.total || ' photos'
    when a.videos = a.total then a.total || ' videos'
    when a.photos + a.videos = 0 then a.total || ' files'
    else a.total || ' attachments'
  end, 140)
  from (
    select count(*) as total, count(*) filter (where x ->> 'mime' like 'image/%') as photos, count(*) filter (where x ->> 'mime' like 'video/%') as videos
    from jsonb_array_elements(m.attachments) x
  ) a;
$$;

/* Everything the push function needs to know, decided in one place: did this really happen a moment ago, who may be told,
   what does it say, and has it been sent already. The text comes from the database, never from the caller. */
create function public.push_to_send(p_actor uuid, p_type text, p_entity_id text, p_event_id text, p_recipients uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_recent constant timestamptz := now() - interval '10 minutes';
  v_message public.messages;
  v_event text;
  v_title text;
  v_body text;
  v_url text := '/notifications';
  v_name text;
  v_group text;
  v_preference text := case p_type
    when 'message' then 'direct_messages'
    when 'follow_request' then 'follow_requests'
    when 'follow_accepted' then 'follow_requests'
    else 'interactions' end;
  v_to uuid[];
begin
  if p_actor is null or coalesce(cardinality(p_recipients), 0) not between 1 and 50 then
    return jsonb_build_object('refused', 'Choose between 1 and 50 people');
  end if;
  delete from public.push_idempotency_keys where expires_at < now();

  -- The "Send a test" button in Settings: only to yourself.
  if p_type in ('system', 'test') then
    if p_recipients <> array[p_actor] then return jsonb_build_object('refused', 'A test goes only to your own devices'); end if;
    v_event := 'test:' || floor(extract(epoch from now()) / 10);
    v_title := 'SINC notifications are on';
    v_body := 'This browser will show your SINC notifications.';
    v_to := p_recipients;
  else
    if public.is_suspended(p_actor) then return jsonb_build_object('refused', 'This account is suspended'); end if;
    select coalesce(nullif(p.name, ''), p.username) into v_name from public.profiles p where p.id = p_actor;

    if p_type = 'message' then
      select m.* into v_message from public.messages m
      where m.conversation_id::text = p_entity_id and m.sender_id = p_actor and m.kind = 'text' and m.deleted_at is null
        and m.created_at > c_recent and (p_event_id is null or m.id::text = p_event_id)
      order by m.created_at desc limit 1;
      select c.name into v_group from public.conversations c where c.id = v_message.conversation_id and c.type = 'group';
      v_event := v_message.id::text;
      v_title := coalesce(v_group, v_name);
      v_body := case when v_group is null then '' else v_name || ': ' end || app_private.message_text(v_message);
      v_url := '/messages/' || v_message.conversation_id;
      select array_agg(cm.user_id) into v_to from public.conversation_members cm
      where cm.conversation_id = v_message.conversation_id and cm.user_id = any (p_recipients)
        and not exists (select 1 from public.conversation_settings s
          where s.conversation_id = cm.conversation_id and s.user_id = cm.user_id and s.muted_until > now());
    elsif p_type = 'follow_request' then
      select array_agg(f.following_user_id), max(f.id::text || extract(epoch from f.updated_at)) into v_to, v_event from public.follow_requests f
      where f.id::text = p_entity_id and f.follower_user_id = p_actor and f.following_user_id = any (p_recipients)
        and f.status = 'pending' and f.updated_at > c_recent;
    elsif p_type = 'follow_accepted' then
      select array_agg(f.follower_user_id), max(f.id::text || extract(epoch from f.accepted_at)) into v_to, v_event from public.follow_requests f
      where f.following_user_id = p_actor and f.follower_user_id = p_recipients[1] and cardinality(p_recipients) = 1
        and f.status = 'accepted' and f.accepted_at > c_recent;
    elsif p_type = 'post_like' then
      -- By post, not by like: taking a like back and giving it again is not news.
      select array_agg(p.user_id), max(p.id::text) into v_to, v_event from public.post_likes l join public.posts p on p.id = l.post_id
      where l.post_id::text = p_entity_id and l.user_id = p_actor and p.user_id = any (p_recipients) and l.created_at > c_recent;
    elsif p_type = 'post_comment' then
      select array[t.user_id], t.id::text into v_to, v_event from (
        select p.user_id, c.id from public.post_comments c join public.posts p on p.id = c.post_id
        where c.post_id::text = p_entity_id and c.user_id = p_actor and p.user_id = any (p_recipients) and c.created_at > c_recent
        order by c.created_at desc limit 1) t;
    elsif p_type = 'post_share' then
      select array_agg(s.recipient_id), max(s.post_id::text) into v_to, v_event from public.post_shares s
      where s.post_id::text = p_entity_id and s.sender_id = p_actor and s.recipient_id = any (p_recipients) and s.created_at > c_recent;
    end if;
    if v_event is null then
      return jsonb_build_object('refused', 'There is nothing new to tell this member');
    end if;

    if p_type <> 'message' then
      select t.title, case when p_type like 'follow%' then t.message else v_name || ' ' || t.message end into v_title, v_body
      from app_private.notification_text(p_actor, p_type, p_entity_id) t;
    end if;
    select array_agg(r) into v_to from unnest(v_to) r
    where r <> p_actor and not app_private.blocked(p_actor, r)
      and not exists (select 1 from public.user_private_details d where d.user_id = r
        and (d.notification_preferences ->> 'web_push_enabled' = 'false' or d.notification_preferences ->> v_preference = 'false'));
  end if;

  -- Whoever writes the key first sends it; a second request for the same event finds it taken.
  with claimed as (
    insert into public.push_idempotency_keys (idempotency_key, state, expires_at)
    select concat_ws(':', p_type, p_actor, v_event, r), 'sent', now() + interval '1 day' from unnest(v_to) r
    on conflict (idempotency_key) do nothing
    returning idempotency_key
  )
  select array_agg(r) into v_to from unnest(v_to) r join claimed on claimed.idempotency_key = concat_ws(':', p_type, p_actor, v_event, r);

  return jsonb_build_object('title', v_title, 'body', v_body, 'url', v_url,
    'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
      from public.push_subscriptions s where s.user_id = any (v_to) and s.is_active));
end $$;
revoke execute on function public.push_to_send(uuid, text, text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.push_to_send(uuid, text, text, text, uuid[]) to service_role;

revoke execute on all functions in schema app_private from public, anon, authenticated;
