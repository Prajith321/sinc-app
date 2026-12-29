-- Members cannot give themselves the verified badge; the rest of their profile still saves.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','alice@example.test','{}',now(),now());
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
do $$
declare denied boolean;
begin
  denied := false;
  begin update public.profiles set is_verified = true where id = auth.uid();
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'a member cannot set is_verified';
  denied := false;
  begin update public.profiles set verification_status = 'verified' where id = auth.uid();
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'a member cannot set verification_status';
  update public.profiles set bio = 'Hello', is_verified = false where id = auth.uid();
  assert (select bio from public.profiles where id = auth.uid()) = 'Hello', 'other fields still save';
end $$;
reset role;
delete from public.profiles where id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
do $$
declare denied boolean := false;
begin
  begin insert into public.profiles (id, name, username, is_verified) values (auth.uid(), 'Alice', 'alice_t', true);
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'a new profile cannot start verified';
  insert into public.profiles (id, name, username) values (auth.uid(), 'Alice', 'alice_t');
end $$;
reset role;
update public.profiles set is_verified = true where id = '00000000-0000-0000-0000-0000000000a1';
do $$ begin assert (select is_verified from public.profiles where username = 'alice_t'), 'server code can verify'; end $$;
rollback;
