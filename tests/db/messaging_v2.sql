-- Messaging v2: receipts, private settings, edits, deletes, reactions, attachments, groups, search,
-- blocks and realtime topics. Runs in a transaction that is always rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
select ('00000000-0000-0000-0000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  k || '@example.test', jsonb_build_object('full_name', n), now(), now()
from (values ('a1', 'Alice Test'), ('b2', 'Bob Test'), ('c3', 'Carol Test'), ('d4', 'Dave Test')) v(k, n);

create function pg_temp.be(k text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000' || k, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.u(k text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000000' || k)::uuid $$;
-- True when the statement is refused.
create function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
create temp table t (k text primary key, id uuid);
grant all on t to authenticated;

set local role authenticated;

-- Direct chat, client-set timestamps and columns
select pg_temp.be('a1');
insert into t select 'dm', public.get_or_create_direct_conversation(pg_temp.u('b2'));
with m as (insert into public.messages (conversation_id, sender_id, content, client_id, created_at)
  select id, pg_temp.u('a1'), 'hello 100% there', '11111111-1111-1111-1111-111111111111', '2001-01-01' from t where k = 'dm' returning id)
insert into t select 'm1', id from m;
do $$ declare dm uuid := (select id from t where k = 'dm'); m1 uuid := (select id from t where k = 'm1'); c jsonb; begin
  assert (select created_at > now() - interval '1 hour' from public.messages where id = m1), 'the server sets created_at';
  assert pg_temp.refused(format('insert into public.messages (conversation_id, sender_id, content, client_id) values (%L, %L, %L, %L)', dm, pg_temp.u('a1'), 'again', '11111111-1111-1111-1111-111111111111')), 'a retry cannot duplicate';
  assert pg_temp.refused(format('insert into public.messages (conversation_id, sender_id, content, kind) values (%L, %L, %L, %L)', dm, pg_temp.u('a1'), 'fake', 'system')), 'system messages cannot be forged';
  assert pg_temp.refused(format('insert into public.messages (conversation_id, sender_id, content) values (%L, %L, %L)', dm, pg_temp.u('b2'), 'as bob')), 'cannot send as someone else';
  assert pg_temp.refused(format('insert into public.messages (conversation_id, sender_id, content) values (%L, %L, %L)', dm, pg_temp.u('a1'), '   ')), 'empty message';
  assert pg_temp.refused(format('insert into public.messages (conversation_id, sender_id, content) values (%L, %L, repeat(%L, 4001))', dm, pg_temp.u('a1'), 'x')), 'too long';
  assert pg_temp.refused(format('insert into public.messages (conversation_id, sender_id, content, attachments) values (%L, %L, %L, %L)', dm, pg_temp.u('a1'), 'x', jsonb_build_array(jsonb_build_object('path', dm || '/' || pg_temp.u('a1') || '/missing.png', 'name', 'a', 'mime', 'image/png', 'size', 1)))), 'attachment must exist in storage';
  c := public.get_conversations() -> 0;
  assert c ->> 'id' = dm::text and (c ->> 'unread_count')::int = 0 and c #>> '{last_message,content}' = 'hello 100% there', 'sender list: ' || c;
end $$;

-- Recipient: unread, delivered, read; the sender sees the receipts
select pg_temp.be('b2');
do $$ declare dm uuid := (select id from t where k = 'dm'); m1 uuid := (select id from t where k = 'm1'); c jsonb; begin
  c := public.get_conversations() -> 0;
  assert (c ->> 'unread_count')::int = 1, 'one unread';
  perform public.mark_messages_delivered();
  assert (select last_delivered_at is not null and last_read_at is null from public.conversation_members where conversation_id = dm and user_id = pg_temp.u('b2')), 'delivered, not read';
  perform public.mark_conversation_read(dm);
  assert (public.get_conversations() #>> '{0,unread_count}')::int = 0, 'read clears unread';
  assert pg_temp.refused(format('select public.edit_message(%L, %L)', m1, 'hacked')), 'cannot edit another person''s message';
  assert pg_temp.refused(format('select public.delete_message(%L)', m1)), 'cannot delete another person''s message';
  update public.messages set content = 'hacked' where id = m1;
  assert (select content from public.messages where id = m1) = 'hello 100% there', 'no direct updates';
  perform public.set_message_reaction(m1, '👍');
  perform public.set_message_reaction(m1, '🎉');
  assert (public.get_messages(dm) #>> '{0,reactions,0,emoji}') = '🎉' and jsonb_array_length(public.get_messages(dm) #> '{0,reactions}') = 1, 'one reaction per person';
  insert into public.conversation_settings (conversation_id, user_id, muted_until, pinned_at) values (dm, pg_temp.u('b2'), 'infinity', now());
end $$;

select pg_temp.be('a1');
do $$ declare dm uuid := (select id from t where k = 'dm'); m1 uuid := (select id from t where k = 'm1'); r uuid; begin
  assert (select last_read_at from public.conversation_members where conversation_id = dm and user_id = pg_temp.u('b2')) is not null, 'sender sees the read receipt';
  assert (select count(*) from public.conversation_settings) = 0, 'mute and pin are private';
  assert public.edit_message(m1, 'hello 50% edited') ->> 'edited_at' is not null, 'own edit';
  assert jsonb_array_length(public.search_messages('50%')) = 1 and jsonb_array_length(public.search_messages('5_%')) = 0, 'wildcards are literal';
  insert into public.messages (conversation_id, sender_id, content, reply_to_id) values (dm, pg_temp.u('a1'), 'a reply', m1) returning id into r;
  assert public.get_messages(dm) #>> '{0,reply_to,content}' = 'hello 50% edited', 'reply preview';
  assert jsonb_array_length(public.get_messages(dm, null, 1)) = 1 and public.get_messages(dm, (select created_at from public.messages where id = r)) #>> '{0,id}' = m1::text, 'paging';
  perform public.delete_message(m1);
  assert public.get_messages(dm) #>> '{1,content}' = '' and public.get_messages(dm) #>> '{1,deleted_at}' is not null and public.get_messages(dm) #> '{1,reactions}' = '[]', 'deleted message is emptied';
  assert pg_temp.refused(format('select public.edit_message(%L, %L)', m1, 'back')), 'deleted messages stay deleted';
  perform public.clear_conversation(dm);
  assert jsonb_array_length(public.get_conversations()) = 0 and jsonb_array_length(public.get_messages(dm)) = 0, 'cleared for the caller';
end $$;

-- Outsider
select pg_temp.be('c3');
do $$ declare dm uuid := (select id from t where k = 'dm'); begin
  assert pg_temp.refused(format('select public.get_messages(%L)', dm)), 'outsider history';
  assert jsonb_array_length(public.get_conversations(dm)) = 0 and jsonb_array_length(public.search_messages('reply')) = 0, 'outsider list and search';
  assert not public.can_use_chat_topic('typing:' || dm, false) and not public.can_use_chat_topic('inbox:' || pg_temp.u('a1'), false), 'outsider topics';
  assert public.can_use_chat_topic('inbox:' || pg_temp.u('c3'), false) and not public.can_use_chat_topic('inbox:' || pg_temp.u('c3'), true), 'own inbox is read-only';
  assert not public.can_read_chat_attachment(dm || '/' || pg_temp.u('a1') || '/x.png') and not public.can_write_chat_attachment(dm || '/' || pg_temp.u('c3') || '/x.png'), 'outsider attachments';
  assert not public.can_read_chat_attachment('nonsense') , 'malformed path';
  assert pg_temp.refused(format('select public.notify_conversation(%L, %L, %L, null)', dm, 'message', '{}')), 'internal helpers are not callable';
  assert pg_temp.refused(format('insert into public.conversation_settings (conversation_id, user_id) values (%L, %L)', dm, pg_temp.u('c3'))), 'settings need membership';
end $$;

-- Bob still has the history; a block then stops sending in both directions
select pg_temp.be('b2');
do $$ declare dm uuid := (select id from t where k = 'dm'); begin
  assert jsonb_array_length(public.get_messages(dm)) = 2, 'clearing is per person';
  perform public.touch_presence(true);
end $$;
insert into t select 'group', public.create_group_conversation('  Design crew ', array[pg_temp.u('a1'), pg_temp.u('c3'), pg_temp.u('b2')]);
select pg_temp.be('a1');
do $$ begin
  assert (select online from public.get_presence(array[pg_temp.u('b2')])), 'presence is visible to contacts';
end $$;
insert into public.blocked_users (blocker_user_id, blocked_user_id) values (pg_temp.u('a1'), pg_temp.u('b2'));
select pg_temp.be('b2');
do $$ declare dm uuid := (select id from t where k = 'dm'); g uuid := (select id from t where k = 'group'); begin
  assert pg_temp.refused(format('insert into public.messages (conversation_id, sender_id, content) values (%L, %L, %L)', dm, pg_temp.u('b2'), 'still here')), 'blocked sender';
  assert (select count(*) from public.get_presence(array[pg_temp.u('a1')])) = 0, 'no presence across a block';
  assert jsonb_array_length(public.get_conversations()) = 1 and (public.get_conversations(dm) #>> '{0,is_blocked}')::boolean, 'blocked chat is hidden but explained by link';
  assert public.get_conversations() #>> '{0,name}' = 'Design crew' and jsonb_array_length(public.get_conversations() #> '{0,members}') = 3, 'group';
  assert pg_temp.refused(format('select public.set_group_admin(%L, %L, false)', g, pg_temp.u('b2'))), 'last admin';
  insert into public.messages (conversation_id, sender_id, content) values (g, pg_temp.u('b2'), 'group hello');
  assert public.add_group_members(g, array[pg_temp.u('d4'), pg_temp.u('c3')]) = 1, 'adds only new people';
end $$;

select pg_temp.be('c3');
do $$ declare g uuid := (select id from t where k = 'group'); c jsonb := public.get_conversations() -> 0; begin
  assert (c ->> 'unread_count')::int = 1, 'system messages are not unread: ' || (c ->> 'unread_count');
  assert pg_temp.refused(format('select public.rename_group(%L, %L)', g, 'x')), 'members cannot rename';
  assert pg_temp.refused(format('select public.remove_group_member(%L, %L)', g, pg_temp.u('d4'))), 'members cannot remove others';
  assert public.get_or_create_direct_conversation(pg_temp.u('b2')) <> g, 'a group is not a direct chat';
end $$;
select pg_temp.be('a1');
do $$ begin
  assert (public.get_conversations() #>> '{0,unread_count}')::int = 0, 'messages from a blocked person do not count';
end $$;
select pg_temp.be('b2');
select public.remove_group_member((select id from t where k = 'group'), pg_temp.u('b2'));
do $$ declare g uuid := (select id from t where k = 'group'); begin
  assert jsonb_array_length(public.get_conversations(g)) = 0, 'left the group';
end $$;
reset role;
do $$ declare g uuid := (select id from t where k = 'group'); begin
  assert (select count(*) from public.conversation_members where conversation_id = g and role = 'admin') = 1, 'someone takes over as admin';
  assert (select count(*) from realtime.messages where topic = 'inbox:' || pg_temp.u('b2') and event = 'message') > 0, 'realtime events are written';
  assert not exists (select 1 from realtime.messages where topic = 'inbox:' || pg_temp.u('a1') and event = 'message' and payload #>> '{message,content}' = 'group hello'), 'no events across a block';
end $$;
select 'messaging_v2: all assertions passed';
rollback;
