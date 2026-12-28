-- Only members of a hub write in its channels, also when a request goes straight to the database.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
select ('00000000-0000-0000-0000-0000000000' || x)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', x || '@example.test',
  jsonb_build_object('full_name', 'Member ' || x, 'username', 'member_' || x), now(), now()
from unnest(array['a1', 'b2', 'c3']) x;
create function pg_temp.as_member(x text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-0000-0000-0000000000' || x, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.id(x text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000000' || x)::uuid $$;
/* The error code a statement ends with, or 'ok'. */
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;
create function pg_temp.say(hub text, author text) returns text language sql as $$
  select pg_temp.try(format('insert into public.domain_messages (domain_id, channel_id, user_id, content) values (%L, ''general'', %L, ''hello'')', hub, pg_temp.id(author)))
$$;

-- A is in tech, B is in design, C is in no hub at all (null, as an older profile may have it).
update public.profiles set domains = array['tech'], is_private = true where id = pg_temp.id('a1');
update public.profiles set domains = array['design'] where id = pg_temp.id('b2');
update public.profiles set domains = null where id = pg_temp.id('c3');

set local role authenticated;
select pg_temp.as_member('a1');
do $$ begin
  assert pg_temp.say('tech', 'a1') = 'ok', 'a member writes in their own hub, also with a private profile';
  assert pg_temp.say('design', 'a1') = '42501', 'being in one hub does not open another';
  assert pg_temp.say('tech', 'b2') = '42501', 'nobody writes in another name';
end $$;
select pg_temp.as_member('b2');
do $$ begin
  assert pg_temp.say('tech', 'b2') = '42501', 'someone outside the hub cannot write';
  assert pg_temp.say('tech', 'a1') = '42501', 'nor in the name of someone inside it';
  assert (select count(*) from public.domain_messages where user_id = pg_temp.id('a1')) = 1, 'signed-in members still read the channel';
end $$;
select pg_temp.as_member('c3');
do $$ begin assert pg_temp.say('tech', 'c3') = '42501', 'a member without any hub cannot write'; end $$;

-- A saved message cannot be moved to another hub.
select pg_temp.as_member('a1');
do $$ begin
  perform pg_temp.try('update public.domain_messages set domain_id = ''design'' where user_id = auth.uid()');
  assert (select domain_id from public.domain_messages where user_id = pg_temp.id('a1')) = 'tech', 'the hub of a message is fixed';
end $$;

-- Joining opens the hub, leaving closes it. What was written stays.
do $$ begin
  update public.profiles set domains = array['tech', 'design'] where id = auth.uid();
  assert pg_temp.say('design', 'a1') = 'ok', 'joining opens the hub at once';
  update public.profiles set domains = array['design'] where id = auth.uid();
  assert pg_temp.say('tech', 'a1') = '42501', 'leaving closes it at once';
  assert (select count(*) from public.domain_messages where user_id = auth.uid()) = 2, 'earlier messages stay';
end $$;

-- Without an account.
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$ begin assert pg_temp.say('tech', 'a1') = '42501', 'a visitor cannot write'; end $$;
rollback;
