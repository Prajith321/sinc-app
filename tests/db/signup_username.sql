-- Choosing a username at sign-up: one name per member whatever the capitals, checked before and during
-- sign-up, and the same for the website and the mobile app. Birth dates are private and 18+.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','zzfirst@example.test','{"name":"Zz First","username":"zzqa_first","date_of_birth":"1999-04-12","terms_accepted":true}',now(),now()),
 ('00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','zzmobile@example.test','{"name":"Zz Mobile"}',now(),now()),
 ('00000000-0000-0000-0000-0000000000c3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','zzbad@example.test','{"name":"Zz Bad","username":"Not Allowed!"}',now(),now());

do $$ begin
  assert (select username from public.profiles where id='00000000-0000-0000-0000-0000000000a1') = 'zzqa_first', 'the chosen username is used';
  assert (select date_of_birth from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000a1') = '1999-04-12', 'the birth date is kept with the private details';
  assert (select username from public.profiles where id='00000000-0000-0000-0000-0000000000b2') like 'zzmobile\_%', 'the mobile app and Google still get a generated username';
  assert (select date_of_birth is null from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000b2'), 'no birth date sent, none stored';
  assert (select username from public.profiles where id='00000000-0000-0000-0000-0000000000c3') like 'zzbad\_%', 'an invalid username is replaced';
end $$;

-- Someone else took the name, or the sender is under 18: no account is created.
do $$ begin
  begin
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
     ('00000000-0000-0000-0000-0000000000d4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','zztwo@example.test','{"username":"zzqa_first"}');
    assert false, 'a taken username was accepted';
  exception when unique_violation then null; end;
  begin
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
     ('00000000-0000-0000-0000-0000000000d4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','zzyoung@example.test',
      jsonb_build_object('date_of_birth', (current_date - interval '17 years')::date));
    assert false, 'someone under 18 was accepted';
  exception when check_violation then null; end;
  assert not exists (select 1 from auth.users where id='00000000-0000-0000-0000-0000000000d4'), 'a refused sign-up left an account behind';
end $$;

-- Signed out: can ask about a name, and learns nothing else.
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
do $$ begin
  assert not public.username_available('zzqa_first'), 'a used name is taken';
  assert public.username_available('zzqa_unused'), 'an unused name is free';
  assert not public.username_available('ab') and not public.username_available('Has Space') and not public.username_available('UPPER') and not public.username_available(null), 'names that break the rules are not offered';
  assert public.suggest_username('Zzqa Unused') = 'zzqaunused', 'made from the full name';
  assert public.suggest_username('  Zzqá  Ünused ') = 'zzqaunused', 'accents are dropped';
  assert public.suggest_username('Zzqa Unused Zzqa Unused Zzqa Unused') ~ '^[a-z0-9_]{3,30}$', 'long names fit';
  assert public.suggest_username('சிவா') ~ '^member', 'names without Latin letters still get one';
  assert public.suggest_username('Al') ~ '^member_al', 'short names are long enough';
  assert (select count(*) from public.profiles) = 0, 'signed-out visitors cannot list members';
end $$;
reset role;
update public.profiles set username = 'ZzqaUnused' where id = '00000000-0000-0000-0000-0000000000b2';
set local role anon;
do $$ begin
  assert not public.username_available('zzqaunused'), 'capitals do not make a different name';
  assert public.suggest_username('Zzqa Unused') = 'zzqaunused2', 'a taken suggestion gets a number';
end $$;

-- Signed in: your own name is free to you, and nobody can take a name with different capitals.
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
do $$ begin
  assert public.username_available('zzqa_first'), 'your own username is not taken by someone else';
  begin
    update public.profiles set username = 'zzqaunused' where id = '00000000-0000-0000-0000-0000000000a1';
    assert false, 'the same name in other capitals was accepted';
  exception when unique_violation then null; end;
end $$;
-- A blocked member is hidden from you, but the name is still taken.
insert into public.blocked_users (blocker_user_id, blocked_user_id) values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000b2');
do $$ begin
  assert not public.username_available('zzqaunused'), 'a blocked member''s username is still taken';
end $$;
select 'signup_username: all assertions passed';
rollback;
