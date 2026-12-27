-- Messaging v2: server-side read state and receipts, replies, edits, deletes, reactions, attachments,
-- pin / mute / archive, groups, search, presence, and private realtime channels.
--
-- Additive only: no table, column, policy or row is dropped. Clients released before this migration
-- keep working (they insert conversation_id, sender_id and content, and read the same columns).

-- ---------------------------------------------------------------------------
-- 1. Columns and tables
-- ---------------------------------------------------------------------------
alter table public.conversations
  add column if not exists type text not null default 'direct',
  add column if not exists name text,
  add column if not exists created_by uuid references public.profiles (id) on delete set null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'conversations_type_check') then
    alter table public.conversations add constraint conversations_type_check check (type in ('direct', 'group'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'conversations_group_name_check') then
    alter table public.conversations add constraint conversations_group_name_check
      check (type = 'direct' or (name is not null and char_length(btrim(name)) between 1 and 80));
  end if;
end $$;

create index if not exists idx_conversations_created_by on public.conversations (created_by);

-- Shared with the other members: receipts and the group role.
alter table public.conversation_members
  add column if not exists role text not null default 'member',
  add column if not exists last_read_at timestamptz,
  add column if not exists last_delivered_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'conversation_members_role_check') then
    alter table public.conversation_members add constraint conversation_members_role_check check (role in ('member', 'admin'));
  end if;
end $$;

-- Private to one member. Kept apart from conversation_members because those rows are readable by
-- the other members, who must not learn that they were muted or archived.
create table if not exists public.conversation_settings (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pinned_at timestamptz,
  muted_until timestamptz,
  archived_at timestamptz,
  marked_unread boolean not null default false,
  cleared_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists idx_conversation_settings_user on public.conversation_settings (user_id);

alter table public.messages
  add column if not exists client_id uuid,
  add column if not exists kind text not null default 'text',
  add column if not exists reply_to_id uuid references public.messages (id) on delete set null,
  add column if not exists forwarded boolean not null default false,
  add column if not exists attachments jsonb not null default '[]'::jsonb,
  add column if not exists edited_at timestamptz,
  add column if not exists deleted_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'messages_kind_check') then
    alter table public.messages add constraint messages_kind_check check (kind in ('text', 'system'));
  end if;
  -- NOT VALID: applies to new and changed rows, never fails on existing data.
  if not exists (select 1 from pg_constraint where conname = 'messages_content_check') then
    alter table public.messages add constraint messages_content_check check (
      char_length(content) <= 4000
      and (deleted_at is not null or btrim(content) <> '' or jsonb_array_length(attachments) > 0)
    ) not valid;
  end if;
end $$;

-- A retried send carries the same client_id, so it can never create a second message.
create unique index if not exists messages_sender_client_id_key on public.messages (sender_id, client_id) where client_id is not null;
create index if not exists idx_messages_reply_to on public.messages (reply_to_id) where reply_to_id is not null;
create index if not exists idx_messages_with_attachments on public.messages (conversation_id, created_at desc) where attachments <> '[]'::jsonb;

create table if not exists public.message_reactions (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists idx_message_reactions_user on public.message_reactions (user_id);

create table if not exists public.user_presence (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  online boolean not null default false,
  last_seen_at timestamptz not null default now()
);

-- Backfill, only where nothing is recorded yet.
update public.conversations c
set last_message_id = m.id, updated_at = m.created_at
from (
  select distinct on (conversation_id) conversation_id, id, created_at
  from public.messages order by conversation_id, created_at desc
) m
where m.conversation_id = c.id and c.last_message_id is null;

-- Someone who replied has read everything before their reply. Anything later stays unread.
update public.conversation_members cm
set last_read_at = m.last_sent, last_delivered_at = m.last_sent
from (select conversation_id, sender_id, max(created_at) as last_sent from public.messages group by 1, 2) m
where m.conversation_id = cm.conversation_id and m.sender_id = cm.user_id and cm.last_read_at is null;

-- ---------------------------------------------------------------------------
-- 2. Access helpers
-- ---------------------------------------------------------------------------
create or replace function public.can_send_to_conversation(_conversation_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_member_of(_conversation_id, (select auth.uid()))
    and exists (
      select 1 from public.conversations c
      where c.id = _conversation_id
        and (c.type = 'group' or exists (
          select 1 from public.conversation_members o
          where o.conversation_id = c.id
            and o.user_id <> (select auth.uid())
            and not public.is_blocked((select auth.uid()), o.user_id)
        ))
    );
$$;

-- Attachment paths are <conversation id>/<sender id>/<random name>.
create or replace function public.can_read_chat_attachment(_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(_path, '/');
begin
  if array_length(v_parts, 1) <> 3 or v_parts[1] !~ '^[0-9a-f-]{36}$' or v_parts[2] !~ '^[0-9a-f-]{36}$' then
    return false;
  end if;
  return public.is_member_of(v_parts[1]::uuid, auth.uid())
    and (v_parts[2]::uuid = auth.uid() or not public.is_blocked(auth.uid(), v_parts[2]::uuid));
end $$;

create or replace function public.can_write_chat_attachment(_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(_path, '/');
begin
  if array_length(v_parts, 1) <> 3 or v_parts[1] !~ '^[0-9a-f-]{36}$' or v_parts[2] is distinct from auth.uid()::text then
    return false;
  end if;
  return public.can_send_to_conversation(v_parts[1]::uuid);
end $$;

-- Realtime topics: inbox:<user id> (written only by the database) and typing:<conversation id>.
create or replace function public.can_use_chat_topic(_topic text, _write boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then return false; end if;
  if _topic = 'inbox:' || auth.uid()::text then return not _write; end if;
  if _topic ~ '^typing:[0-9a-f-]{36}$' then
    return public.can_send_to_conversation(substr(_topic, 8)::uuid);
  end if;
  return false;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Row level security
-- ---------------------------------------------------------------------------
alter table public.conversation_settings enable row level security;
alter table public.message_reactions enable row level security;
alter table public.user_presence enable row level security;

drop policy if exists conversation_settings_select_own on public.conversation_settings;
create policy conversation_settings_select_own on public.conversation_settings for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists conversation_settings_insert_own on public.conversation_settings;
create policy conversation_settings_insert_own on public.conversation_settings for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member_of(conversation_id, (select auth.uid())));
drop policy if exists conversation_settings_update_own on public.conversation_settings;
create policy conversation_settings_update_own on public.conversation_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.is_member_of(conversation_id, (select auth.uid())));

-- Read through the message's own policy; written only by set_message_reaction().
drop policy if exists message_reactions_select_visible on public.message_reactions;
create policy message_reactions_select_visible on public.message_reactions for select to authenticated
  using (exists (select 1 from public.messages m where m.id = message_id));

-- Other people's presence is only available through get_presence() / get_conversations().
drop policy if exists user_presence_select_own on public.user_presence;
create policy user_presence_select_own on public.user_presence for select to authenticated
  using (user_id = (select auth.uid()));

-- RESTRICTIVE: narrows the existing insert policies. A member could previously keep writing to
-- someone who had blocked them, and nothing stopped a client from forging the new system columns.
drop policy if exists messages_insert_guard on public.messages;
create policy messages_insert_guard on public.messages as restrictive for insert to authenticated
  with check (
    kind = 'text' and edited_at is null and deleted_at is null
    and public.can_send_to_conversation(conversation_id)
  );

-- ---------------------------------------------------------------------------
-- 4. Attachment bucket (private)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-attachments', 'chat-attachments', false, 26214400, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/webm', 'video/quicktime',
  'application/pdf', 'text/plain', 'text/csv', 'application/zip',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists chat_attachments_select_member on storage.objects;
create policy chat_attachments_select_member on storage.objects for select to authenticated
  using (bucket_id = 'chat-attachments' and public.can_read_chat_attachment(name));
drop policy if exists chat_attachments_insert_sender on storage.objects;
create policy chat_attachments_insert_sender on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-attachments' and public.can_write_chat_attachment(name));
drop policy if exists chat_attachments_delete_sender on storage.objects;
create policy chat_attachments_delete_sender on storage.objects for delete to authenticated
  using (bucket_id = 'chat-attachments' and (storage.foldername(name))[2] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- 5. Realtime authorization (private channels)
-- ---------------------------------------------------------------------------
drop policy if exists chat_topics_receive on realtime.messages;
create policy chat_topics_receive on realtime.messages for select to authenticated
  using (extension = 'broadcast' and public.can_use_chat_topic((select realtime.topic()), false));
drop policy if exists chat_topics_send on realtime.messages;
create policy chat_topics_send on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and public.can_use_chat_topic((select realtime.topic()), true));

-- ---------------------------------------------------------------------------
-- 6. Message JSON: one shape for history, realtime and search
-- ---------------------------------------------------------------------------
create or replace function public.chat_message_json(m public.messages)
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
                 from public.messages r where r.id = m.reply_to_id),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'emoji', x.emoji) order by x.created_at)
                 from public.message_reactions x where x.message_id = m.id), '[]'::jsonb)
  );
$$;

-- Sends one event to each member's private inbox, skipping anyone blocked by or blocking the actor.
create or replace function public.notify_conversation(_conversation_id uuid, _event text, _payload jsonb, _actor uuid)
returns void language sql security definer set search_path = '' as $$
  select realtime.send(_payload, _event, 'inbox:' || cm.user_id::text, true)
  from public.conversation_members cm
  where cm.conversation_id = _conversation_id
    and (_actor is null or cm.user_id = _actor or not public.is_blocked(cm.user_id, _actor));
$$;

-- ---------------------------------------------------------------------------
-- 7. Triggers
-- ---------------------------------------------------------------------------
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
  ) then
    raise exception 'The message you are replying to is not in this conversation' using errcode = '22023';
  end if;
  if jsonb_typeof(new.attachments) <> 'array' or jsonb_array_length(new.attachments) > 10 then
    raise exception 'A message can have up to 10 attachments' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(new.attachments) loop
    if coalesce(v_item ->> 'path', '') not like new.conversation_id::text || '/' || new.sender_id::text || '/%'
      or char_length(coalesce(v_item ->> 'name', '')) not between 1 and 255
      or coalesce(v_item ->> 'mime', '') = ''
      or jsonb_typeof(v_item -> 'size') is distinct from 'number'
      or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-attachments' and o.name = v_item ->> 'path')
    then
      raise exception 'An attachment is missing or not valid' using errcode = '22023';
    end if;
  end loop;
  return new;
end $$;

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
  perform public.notify_conversation(new.conversation_id, 'message', jsonb_build_object('message', public.chat_message_json(new)), new.sender_id);
  return null;
end $$;

create or replace function public.messages_after_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify_conversation(new.conversation_id, 'message_updated', jsonb_build_object('message', public.chat_message_json(new)), new.sender_id);
  return null;
end $$;

create or replace function public.message_reactions_after_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row public.message_reactions := coalesce(new, old);
  v_conversation uuid;
begin
  select conversation_id into v_conversation from public.messages where id = v_row.message_id;
  if v_conversation is not null then
    perform public.notify_conversation(v_conversation, 'reaction', jsonb_build_object(
      'conversation_id', v_conversation, 'message_id', v_row.message_id, 'user_id', v_row.user_id,
      'emoji', case when tg_op = 'DELETE' then null else v_row.emoji end), v_row.user_id);
  end if;
  return null;
end $$;

-- Statement level, so creating a 50 person group sends 50 events rather than 2,500.
create or replace function public.conversation_members_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  for v_id in select distinct conversation_id from changed loop
    perform public.notify_conversation(v_id, 'conversation', jsonb_build_object('conversation_id', v_id), null);
  end loop;
  if tg_op = 'DELETE' then
    perform realtime.send(jsonb_build_object('conversation_id', c.conversation_id), 'conversation', 'inbox:' || c.user_id::text, true) from changed c;
  end if;
  return null;
end $$;

create or replace function public.conversation_members_updated()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  for v_row in
    select n.*, n.role is distinct from o.role as role_changed
    from new_rows n join old_rows o on o.id = n.id
    where n.role is distinct from o.role or n.last_read_at is distinct from o.last_read_at or n.last_delivered_at is distinct from o.last_delivered_at
  loop
    if v_row.role_changed then
      perform public.notify_conversation(v_row.conversation_id, 'conversation', jsonb_build_object('conversation_id', v_row.conversation_id), null);
    else
      perform public.notify_conversation(v_row.conversation_id, 'receipt', jsonb_build_object(
        'conversation_id', v_row.conversation_id, 'user_id', v_row.user_id,
        'last_read_at', v_row.last_read_at, 'last_delivered_at', v_row.last_delivered_at), v_row.user_id);
    end if;
  end loop;
  return null;
end $$;

-- Keeps one person's own devices in step.
create or replace function public.conversation_settings_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('conversation_id', new.conversation_id), 'conversation', 'inbox:' || new.user_id::text, true);
  return null;
end $$;

create or replace trigger messages_before_insert before insert on public.messages
  for each row execute function public.messages_before_insert();
create or replace trigger messages_after_insert after insert on public.messages
  for each row execute function public.messages_after_insert();
create or replace trigger messages_after_update after update of content, attachments, edited_at, deleted_at on public.messages
  for each row execute function public.messages_after_update();
create or replace trigger message_reactions_after_change after insert or update or delete on public.message_reactions
  for each row execute function public.message_reactions_after_change();
create or replace trigger conversation_members_after_insert after insert on public.conversation_members
  referencing new table as changed for each statement execute function public.conversation_members_changed();
create or replace trigger conversation_members_after_delete after delete on public.conversation_members
  referencing old table as changed for each statement execute function public.conversation_members_changed();
create or replace trigger conversation_members_after_update after update on public.conversation_members
  referencing old table as old_rows new table as new_rows for each statement execute function public.conversation_members_updated();
create or replace trigger conversation_settings_after_change after insert or update on public.conversation_settings
  for each row execute function public.conversation_settings_changed();

-- ---------------------------------------------------------------------------
-- 8. Reading
-- ---------------------------------------------------------------------------
-- The signed-in member's conversations, newest first. With an id, just that one, even if it is
-- empty, deleted from the list or blocked, so a direct link can explain itself.
create or replace function public.get_conversations(p_conversation_id uuid default null, p_limit integer default 200)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as id),
  mine as (
    select c.id, c.type, c.name, c.created_by, c.created_at, c.updated_at,
      cm.role, cm.last_read_at,
      s.pinned_at, s.muted_until, s.archived_at, coalesce(s.marked_unread, false) as marked_unread, s.cleared_at,
      case when c.type = 'direct' then exists (
        select 1 from public.conversation_members o
        where o.conversation_id = c.id and o.user_id <> me.id and public.is_blocked(me.id, o.user_id)
      ) else false end as is_blocked
    from me
    join public.conversation_members cm on cm.user_id = me.id
    join public.conversations c on c.id = cm.conversation_id
    left join public.conversation_settings s on s.conversation_id = c.id and s.user_id = me.id
    where p_conversation_id is null or c.id = p_conversation_id
  ),
  listed as (
    select mine.*, lm.message, lm.created_at as last_at
    from mine cross join me
    left join lateral (
      select public.chat_message_json(m) as message, m.created_at
      from public.messages m
      where m.conversation_id = mine.id
        and m.created_at > coalesce(mine.cleared_at, '-infinity')
        and (m.sender_id = me.id or not public.is_blocked(me.id, m.sender_id))
      order by m.created_at desc limit 1
    ) lm on true
    where p_conversation_id is not null
      -- Hide blocked chats and chats deleted or never started by this member.
      or (not mine.is_blocked and (lm.created_at is not null or mine.type = 'group' and mine.cleared_at is null))
    order by (mine.pinned_at is not null) desc, coalesce(lm.created_at, mine.updated_at) desc
    limit least(greatest(p_limit, 1), 500)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'type', l.type, 'name', l.name, 'created_by', l.created_by, 'my_role', l.role,
    'updated_at', coalesce(l.last_at, l.updated_at, l.created_at),
    'last_message', l.message,
    'unread_count', (
      select count(*) from (
        select 1 from public.messages m
        where m.conversation_id = l.id and m.sender_id <> me.id and m.kind = 'text' and m.deleted_at is null
          and m.created_at > greatest(coalesce(l.last_read_at, '-infinity'), coalesce(l.cleared_at, '-infinity'))
          and not public.is_blocked(me.id, m.sender_id)
        limit 100
      ) u),
    'marked_unread', l.marked_unread,
    'pinned_at', l.pinned_at, 'muted_until', l.muted_until, 'archived_at', l.archived_at,
    'is_blocked', l.is_blocked,
    'members', (
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'username', p.username, 'headline', p.role, 'avatar_url', p.avatar_url,
        'role', o.role, 'last_read_at', o.last_read_at, 'last_delivered_at', o.last_delivered_at,
        'online', not b.blocked and coalesce(up.online and up.last_seen_at > now() - interval '2 minutes', false),
        'last_seen_at', case when b.blocked then null else up.last_seen_at end
      ) order by o.created_at, p.name)
      from public.conversation_members o
      join public.profiles p on p.id = o.user_id
      left join public.user_presence up on up.user_id = o.user_id
      cross join lateral (select public.is_blocked(me.id, o.user_id) as blocked) b
      where o.conversation_id = l.id)
  ) order by (l.pinned_at is not null) desc, coalesce(l.last_at, l.updated_at) desc), '[]'::jsonb)
  from listed l cross join me;
$$;

-- One page of history, newest first. Pass the oldest created_at you have to get the page before it.
create or replace function public.get_messages(p_conversation_id uuid, p_before timestamptz default null, p_limit integer default 40)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_cleared timestamptz;
begin
  if v_me is null or not public.is_member_of(p_conversation_id, v_me) then
    raise exception 'You are not in this conversation' using errcode = '42501';
  end if;
  select cleared_at into v_cleared from public.conversation_settings where conversation_id = p_conversation_id and user_id = v_me;
  return (
    select coalesce(jsonb_agg(public.chat_message_json(m) order by m.created_at desc, m.id desc), '[]'::jsonb)
    from (
      select * from public.messages x
      where x.conversation_id = p_conversation_id
        and x.created_at < coalesce(p_before, 'infinity')
        and x.created_at > coalesce(v_cleared, '-infinity')
        and (x.sender_id = v_me or not public.is_blocked(v_me, x.sender_id))
      order by x.created_at desc, x.id desc
      limit least(greatest(p_limit, 1), 200)
    ) y join public.messages m on m.id = y.id
  );
end $$;

-- Text search over the member's own conversations. Wildcards in the query are literal characters.
create or replace function public.search_messages(p_query text, p_conversation_id uuid default null, p_limit integer default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.chat_message_json(m) order by m.created_at desc), '[]'::jsonb)
  from (
    select x.id
    from public.conversation_members cm
    join public.messages x on x.conversation_id = cm.conversation_id
    left join public.conversation_settings s on s.conversation_id = cm.conversation_id and s.user_id = cm.user_id
    where cm.user_id = auth.uid()
      and char_length(btrim(p_query)) >= 2
      and (p_conversation_id is null or cm.conversation_id = p_conversation_id)
      and x.deleted_at is null and x.kind = 'text'
      and x.created_at > coalesce(s.cleared_at, '-infinity')
      and x.content not like '{"type":"shared_post"%'
      and (x.content ilike '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        or exists (select 1 from jsonb_array_elements(x.attachments) a
                   where a ->> 'name' ilike '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'))
      and (x.sender_id = cm.user_id or not public.is_blocked(cm.user_id, x.sender_id))
    order by x.created_at desc
    limit least(greatest(p_limit, 1), 100)
  ) hit join public.messages m on m.id = hit.id;
$$;

-- Presence of people the caller shares a conversation with.
create or replace function public.get_presence(p_user_ids uuid[])
returns table (user_id uuid, online boolean, last_seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select up.user_id, up.online and up.last_seen_at > now() - interval '2 minutes', up.last_seen_at
  from public.user_presence up
  where up.user_id = any (p_user_ids[1:200])
    and not public.is_blocked(auth.uid(), up.user_id)
    and exists (
      select 1 from public.conversation_members a
      join public.conversation_members b on b.conversation_id = a.conversation_id
      where a.user_id = auth.uid() and b.user_id = up.user_id);
$$;

-- ---------------------------------------------------------------------------
-- 9. Writing
-- ---------------------------------------------------------------------------
create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  -- Only touches the row when there is something new, so opening a chat does not broadcast for nothing.
  update public.conversation_members cm
  set last_read_at = clock_timestamp(), last_delivered_at = clock_timestamp()
  where cm.conversation_id = p_conversation_id and cm.user_id = v_me
    and exists (select 1 from public.messages m
      where m.conversation_id = p_conversation_id and m.sender_id <> v_me
        and m.created_at > coalesce(cm.last_read_at, '-infinity'));
  update public.conversation_settings set marked_unread = false, updated_at = now()
  where conversation_id = p_conversation_id and user_id = v_me and marked_unread;
end $$;

create or replace function public.mark_messages_delivered()
returns void language sql security definer set search_path = '' as $$
  update public.conversation_members cm set last_delivered_at = clock_timestamp()
  where cm.user_id = auth.uid()
    and exists (select 1 from public.messages m
      where m.conversation_id = cm.conversation_id and m.sender_id <> cm.user_id
        and m.created_at > coalesce(cm.last_delivered_at, '-infinity'));
$$;

create or replace function public.touch_presence(p_online boolean default true)
returns void language sql security definer set search_path = '' as $$
  insert into public.user_presence (user_id, online, last_seen_at)
  select auth.uid(), p_online, now() where auth.uid() is not null
  on conflict (user_id) do update set online = excluded.online, last_seen_at = excluded.last_seen_at;
$$;

create or replace function public.edit_message(p_message_id uuid, p_content text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_row public.messages;
begin
  update public.messages m set content = btrim(p_content), edited_at = clock_timestamp()
  where m.id = p_message_id and m.sender_id = auth.uid() and m.kind = 'text' and m.deleted_at is null
    and m.content not like '{"type":"shared_post"%'
    and public.can_send_to_conversation(m.conversation_id)
  returning * into v_row;
  if v_row.id is null then
    raise exception 'This message cannot be edited' using errcode = '42501';
  end if;
  return public.chat_message_json(v_row);
end $$;

-- Returns the attachment paths so the client can also remove the files (its storage policy allows it).
create or replace function public.delete_message(p_message_id uuid)
returns text[] language plpgsql security definer set search_path = '' as $$
declare
  v_attachments jsonb;
begin
  select attachments into v_attachments from public.messages
  where id = p_message_id and sender_id = auth.uid() and kind = 'text' and deleted_at is null for update;
  if not found then
    raise exception 'This message cannot be deleted' using errcode = '42501';
  end if;
  delete from public.message_reactions where message_id = p_message_id;
  update public.messages set content = '', attachments = '[]'::jsonb, deleted_at = clock_timestamp() where id = p_message_id;
  return array(select a ->> 'path' from jsonb_array_elements(v_attachments) a);
end $$;

-- One reaction per person per message. NULL removes it.
create or replace function public.set_message_reaction(p_message_id uuid, p_emoji text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.messages m
    where m.id = p_message_id and m.deleted_at is null and m.kind = 'text'
      and public.can_send_to_conversation(m.conversation_id)
      and not public.is_blocked(auth.uid(), m.sender_id)
  ) then
    raise exception 'You cannot react to this message' using errcode = '42501';
  end if;
  if p_emoji is null then
    delete from public.message_reactions where message_id = p_message_id and user_id = auth.uid();
  else
    insert into public.message_reactions (message_id, user_id, emoji) values (p_message_id, auth.uid(), p_emoji)
    on conflict (message_id, user_id) do update set emoji = excluded.emoji, created_at = now();
  end if;
end $$;

-- Deletes the conversation for the caller only. It comes back if a new message arrives.
create or replace function public.clear_conversation(p_conversation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member_of(p_conversation_id, auth.uid()) then
    raise exception 'You are not in this conversation' using errcode = '42501';
  end if;
  insert into public.conversation_settings (conversation_id, user_id, cleared_at)
  values (p_conversation_id, auth.uid(), clock_timestamp())
  on conflict (conversation_id, user_id) do update
    set cleared_at = excluded.cleared_at, pinned_at = null, archived_at = null, marked_unread = false, updated_at = now();
end $$;

-- ---------------------------------------------------------------------------
-- 10. Groups
-- ---------------------------------------------------------------------------
create or replace function public.post_group_event(_conversation_id uuid, _text text)
returns void language sql security definer set search_path = '' as $$
  insert into public.messages (conversation_id, sender_id, content, kind)
  values (_conversation_id, auth.uid(), _text, 'system');
$$;

create or replace function public.assert_group_admin(_conversation_id uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.conversation_members cm join public.conversations c on c.id = cm.conversation_id
    where cm.conversation_id = _conversation_id and cm.user_id = auth.uid() and cm.role = 'admin' and c.type = 'group'
  ) then
    raise exception 'Only a group admin can do that' using errcode = '42501';
  end if;
end $$;

create or replace function public.create_group_conversation(p_name text, p_member_ids uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_members uuid[];
begin
  if v_me is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Give the group a name of up to 80 characters' using errcode = '22023';
  end if;
  select array_agg(p.id) into v_members from public.profiles p
  where p.id = any (p_member_ids) and p.id <> v_me and not public.is_blocked(v_me, p.id);
  if coalesce(array_length(v_members, 1), 0) not between 1 and 49 then
    raise exception 'Choose between 1 and 49 people' using errcode = '22023';
  end if;
  insert into public.conversations (type, name, created_by) values ('group', btrim(p_name), v_me) returning id into v_id;
  insert into public.conversation_members (conversation_id, user_id, role)
  select v_id, v_me, 'admin' union all select v_id, unnest(v_members), 'member';
  perform public.post_group_event(v_id, (select name from public.profiles where id = v_me) || ' created the group');
  return v_id;
end $$;

create or replace function public.rename_group(p_conversation_id uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_group_admin(p_conversation_id);
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Give the group a name of up to 80 characters' using errcode = '22023';
  end if;
  update public.conversations set name = btrim(p_name) where id = p_conversation_id;
  perform public.post_group_event(p_conversation_id, (select name from public.profiles where id = auth.uid()) || ' renamed the group to ' || btrim(p_name));
  perform public.notify_conversation(p_conversation_id, 'conversation', jsonb_build_object('conversation_id', p_conversation_id), null);
end $$;

create or replace function public.add_group_members(p_conversation_id uuid, p_member_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_added uuid[];
begin
  perform public.assert_group_admin(p_conversation_id);
  perform 1 from public.conversations where id = p_conversation_id for update;
  select array_agg(p.id) into v_added from public.profiles p
  where p.id = any (p_member_ids) and not public.is_blocked(auth.uid(), p.id)
    and not public.is_member_of(p_conversation_id, p.id);
  if v_added is null then return 0; end if;
  if (select count(*) from public.conversation_members where conversation_id = p_conversation_id) + array_length(v_added, 1) > 50 then
    raise exception 'A group can have up to 50 people' using errcode = '22023';
  end if;
  insert into public.conversation_members (conversation_id, user_id) select p_conversation_id, unnest(v_added);
  perform public.post_group_event(p_conversation_id, left((select name from public.profiles where id = auth.uid()) || ' added '
    || (select string_agg(name, ', ' order by name) from public.profiles where id = any (v_added)), 500));
  return array_length(v_added, 1);
end $$;

-- An admin removes someone, or a member leaves. If the last admin leaves, the longest-standing member takes over.
create or replace function public.remove_group_member(p_conversation_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_leaving boolean := p_user_id = auth.uid();
begin
  if not v_leaving then
    perform public.assert_group_admin(p_conversation_id);
  end if;
  perform 1 from public.conversations where id = p_conversation_id and type = 'group' for update;
  if not found or not public.is_member_of(p_conversation_id, p_user_id) then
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

create or replace function public.set_group_admin(p_conversation_id uuid, p_user_id uuid, p_admin boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_group_admin(p_conversation_id);
  if not p_admin and not exists (
    select 1 from public.conversation_members where conversation_id = p_conversation_id and role = 'admin' and user_id <> p_user_id
  ) then
    raise exception 'A group needs at least one admin' using errcode = '22023';
  end if;
  update public.conversation_members set role = case when p_admin then 'admin' else 'member' end
  where conversation_id = p_conversation_id and user_id = p_user_id;
end $$;

-- Same function as before, but a two-person group is no longer mistaken for the direct chat.
create or replace function public.get_or_create_direct_conversation(p_other_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_conversation_id uuid;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_other_user_id is null or p_other_user_id = v_me then
    raise exception 'Choose another member to message' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_other_user_id) then
    raise exception 'That member does not exist' using errcode = 'P0002';
  end if;
  if public.is_blocked(v_me, p_other_user_id) then
    raise exception 'You cannot message this member' using errcode = '42501';
  end if;
  -- Serialize concurrent creation for the same pair so two taps cannot create two DMs.
  perform pg_advisory_xact_lock(
    hashtextextended(least(v_me, p_other_user_id)::text || greatest(v_me, p_other_user_id)::text, 0)
  );
  select cm1.conversation_id into v_conversation_id
  from public.conversation_members cm1
  join public.conversation_members cm2 on cm2.conversation_id = cm1.conversation_id and cm2.user_id = p_other_user_id
  join public.conversations c on c.id = cm1.conversation_id and c.type = 'direct'
  where cm1.user_id = v_me
    and (select count(*) from public.conversation_members x where x.conversation_id = cm1.conversation_id) = 2
  order by cm1.created_at
  limit 1;
  if v_conversation_id is not null then
    return v_conversation_id;
  end if;
  insert into public.conversations default values returning id into v_conversation_id;
  insert into public.conversation_members (conversation_id, user_id)
  values (v_conversation_id, v_me), (v_conversation_id, p_other_user_id);
  return v_conversation_id;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Privileges. Tables: only what the policies above allow. Functions: signed-in members only;
-- helpers that take an arbitrary conversation or build payloads are not callable at all.
-- ---------------------------------------------------------------------------
revoke all on public.conversation_settings, public.message_reactions, public.user_presence from anon, authenticated;
grant select, insert, update on public.conversation_settings to authenticated;
grant select on public.message_reactions, public.user_presence to authenticated;
grant all on public.conversation_settings, public.message_reactions, public.user_presence to service_role;

do $$
declare
  f text;
begin
  foreach f in array array[
    'chat_message_json(public.messages)', 'notify_conversation(uuid, text, jsonb, uuid)', 'post_group_event(uuid, text)', 'assert_group_admin(uuid)',
    'messages_before_insert()', 'messages_after_insert()', 'messages_after_update()', 'message_reactions_after_change()',
    'conversation_members_changed()', 'conversation_members_updated()', 'conversation_settings_changed()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'can_send_to_conversation(uuid)', 'can_read_chat_attachment(text)', 'can_write_chat_attachment(text)', 'can_use_chat_topic(text, boolean)',
    'get_conversations(uuid, integer)', 'get_messages(uuid, timestamptz, integer)', 'search_messages(text, uuid, integer)', 'get_presence(uuid[])',
    'mark_conversation_read(uuid)', 'mark_messages_delivered()', 'touch_presence(boolean)', 'edit_message(uuid, text)', 'delete_message(uuid)',
    'set_message_reaction(uuid, text)', 'clear_conversation(uuid)', 'create_group_conversation(text, uuid[])', 'rename_group(uuid, text)',
    'add_group_members(uuid, uuid[])', 'remove_group_member(uuid, uuid)', 'set_group_admin(uuid, uuid, boolean)',
    'get_or_create_direct_conversation(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
