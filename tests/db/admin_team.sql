-- Admin team: who may do what, invitations, last owner, log that cannot change, server operations.
begin;
--include admin_setup.inc

-- 1. Nobody reads the tables directly, and helpers and server functions are out of reach.
do $$
declare t text; r text;
begin
  foreach t in array array['team_members','admin_log','admin_operations','member_notices'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.'||t)::regclass), t||' has RLS';
    foreach r in array array['anon','authenticated','service_role'] loop
      assert not has_table_privilege(r, 'public.'||t, 'select,insert,update,delete,truncate'), r||' has no access to '||t;
    end loop;
  end loop;
  assert not has_schema_privilege('authenticated','admin_private','usage'), 'helpers are private';
  assert not has_schema_privilege('service_role','admin_private','usage'), 'helpers are private to the server key too';
  assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\_%' and has_function_privilege('anon', p.oid, 'execute')), 'visitors call no admin function';
  assert not exists (select 1 from pg_proc p where p.pronamespace in ('public'::regnamespace,'admin_private'::regnamespace) and p.proname like any (array['admin\_%','keep_an_owner','account_deletion_blocked'])
    and p.prosecdef and not (coalesce(p.proconfig, '{}') @> array['search_path=""'])), 'every definer function fixes search_path';
  foreach t in array array['admin_operation_work(uuid)','admin_finish_operation(uuid,uuid,boolean,text)','admin_bootstrap_owner(text)','admin_has_owner()','account_deletion_blocked(uuid)'] loop
    assert not has_function_privilege('authenticated','public.'||t,'execute'), t||' is for the server only';
  end loop;
end $$;

set local role authenticated;

-- 2. Every admin function refuses everyone without a working team login.
do $$
declare
  who text; f text; c text;
  calls text[] := array[
    'select public.admin_team()', 'select public.admin_open_operations()', 'select public.admin_activity()',
    'select public.admin_invite(''t_member'',''support'')',
    'select public.admin_change_role(pg_temp.id(''moderator''),''support'',''a good reason'')',
    'select public.admin_remove_team_member(pg_temp.id(''moderator''),''a good reason'')',
    'select public.admin_reset_authenticator(pg_temp.id(''moderator''),''a good reason'')',
    'select public.admin_claim_operation(gen_random_uuid())'];
begin
  foreach f in array calls loop
    foreach who in array array['member','revoked','expired'] loop
      perform pg_temp.login(who);
      c := pg_temp.code(f);
      assert c = 'not_found', format('%s as %s gave %s', f, who, c);
    end loop;
    foreach who in array array['owner','moderator','support'] loop
      perform pg_temp.login(who, 'aal1');
      c := pg_temp.code(f);
      assert c = 'not_found', format('%s as %s without a code gave %s', f, who, c);
    end loop;
    perform pg_temp.login(null);
    c := pg_temp.code(f);
    assert c = 'not_found', format('%s logged out gave %s', f, c);
  end loop;
  -- Only owners manage the team.
  foreach f in array calls[1:1] || calls[4:7] loop
    foreach who in array array['moderator','support'] loop
      perform pg_temp.login(who);
      c := pg_temp.code(f);
      assert c = 'not_allowed', format('%s as %s gave %s', f, who, c);
    end loop;
  end loop;
end $$;

-- 3. A token on its own is not enough: the login must still exist and an authenticator must be set up.
reset role;
delete from auth.sessions where user_id = pg_temp.id('owner2');
delete from auth.mfa_factors where user_id = pg_temp.id('moderator2');
set local role authenticated;
do $$ begin
  perform pg_temp.login('owner2');
  assert pg_temp.code('select public.admin_team()') = 'not_found', 'an ended login has no access';
  perform pg_temp.login('moderator2');
  assert pg_temp.code('select public.admin_activity()') = 'not_found', 'no authenticator, no access';
  assert public.admin_session() ->> 'state' = 'setup', 'they are asked to set one up';
end $$;
reset role;
insert into auth.sessions (id, user_id, created_at, updated_at, aal) select session, id, now(), now(), 'aal2' from people where name = 'owner2';
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at, secret) values (gen_random_uuid(), pg_temp.id('moderator2'), 'totp', 'verified', now(), now(), 'x');
set local role authenticated;

-- 4. What /admin says to each person.
do $$ begin
  perform pg_temp.login('member');  assert public.admin_session() = '{"state":"none"}', 'members learn nothing';
  perform pg_temp.login('revoked'); assert public.admin_session() = '{"state":"none"}', 'nor do former team members';
  perform pg_temp.login('expired'); assert public.admin_session() ->> 'state' = 'expired', 'an old invitation has ended';
  assert public.admin_confirm_authenticator() ->> 'code' = 'expired', 'and cannot be used';
  perform pg_temp.login('support', 'aal1'); assert public.admin_session() ->> 'state' = 'code', 'a code is needed';
  assert not public.admin_session() ? 'actions', 'nothing more is said before the code';
  perform pg_temp.login('support'); assert public.admin_session() ->> 'state' = 'ready', 'then they are in';
  assert not (public.admin_session() -> 'actions') ? 'view_team', 'and see what support may do';
end $$;

-- 5. Invitations: recent code, right person, once, seven days.
do $$ declare s jsonb; begin
  perform pg_temp.login('owner', 'aal2', 600);
  assert pg_temp.code('select public.admin_invite(''t_member'',''support'')') = 'code_needed', 'team changes need a recent code';
  perform pg_temp.login('owner');
  assert pg_temp.code('select public.admin_invite(''nobody_here'',''support'')') = 'invalid', 'must be a member';
  assert pg_temp.code('select public.admin_invite(''t_member'',''admin'')') = 'invalid', 'must be a known role';
  assert pg_temp.code('select public.admin_invite(''@T_Member'',''support'')') = 'ok', 'the owner invites';
  assert pg_temp.code('select public.admin_invite(''t_member'',''owner'')') = 'invalid', 'not twice';
  perform pg_temp.login('member');
  assert pg_temp.code('select public.admin_activity()') = 'not_found', 'an invitation alone gives no access';
  perform pg_temp.login('member', 'aal1');
  assert public.admin_confirm_authenticator() ->> 'code' = 'code_needed', 'accepting needs a code';
  perform pg_temp.login('member2');
  assert public.admin_confirm_authenticator() ->> 'code' = 'not_found', 'nobody else can use it';
  perform pg_temp.login('member', 'aal2', 600);
  assert public.admin_confirm_authenticator() ->> 'code' = 'code_needed', 'an old login cannot accept it';
  perform pg_temp.login('member');
  assert (public.admin_confirm_authenticator() ->> 'ok')::boolean, 'the invited person accepts';
  perform pg_temp.login('member', 'aal2', 60);
  assert pg_temp.code('select public.admin_activity()') = 'not_found', 'a login from before this authenticator does not count';
  perform pg_temp.login('member');
  assert pg_temp.code('select public.admin_activity()') = 'ok', 'and is in';
  assert pg_temp.code('select public.admin_team()') = 'not_allowed', 'as support, not as owner';
end $$;

-- 6. Role changes and removal take effect at once, with the same token.
do $$ declare c text; begin
  perform pg_temp.login('owner');
  assert pg_temp.code('select public.admin_change_role(pg_temp.id(''member''),''moderator'',''no'')') = 'reason_needed', 'a reason is needed';
  assert pg_temp.code('select public.admin_change_role(pg_temp.id(''member''),''owner'',''Runs SINC with me'')') = 'ok', 'promoted';
  perform pg_temp.login('member'); assert pg_temp.code('select public.admin_team()') = 'ok', 'now an owner';
  perform pg_temp.login('owner');
  assert pg_temp.code('select public.admin_remove_team_member(pg_temp.id(''member''),''Left the company'')') = 'ok', 'removed';
  perform pg_temp.login('member'); assert pg_temp.code('select public.admin_team()') = 'not_found', 'out at once';
  assert public.admin_session() ->> 'state' = 'none', 'and /admin does not exist for them';
end $$;

-- 7. There is always an owner.
do $$ declare denied boolean := false; begin
  perform pg_temp.login('owner');
  assert pg_temp.code('select public.admin_remove_team_member(pg_temp.id(''owner2''),''Two is too many'')') = 'ok', 'one of two owners can go';
  assert pg_temp.code('select public.admin_remove_team_member(pg_temp.id(''owner''),''I am leaving'')') = 'last_owner', 'the last cannot';
  assert pg_temp.code('select public.admin_change_role(pg_temp.id(''owner''),''support'',''I am tired'')') = 'last_owner', 'nor step down';
end $$;
reset role;
do $$ declare denied boolean := false; begin
  assert public.account_deletion_blocked(pg_temp.id('owner')), 'their account cannot be deleted';
  assert not public.account_deletion_blocked(pg_temp.id('member2')), 'others can';
  begin delete from auth.users where id = pg_temp.id('owner'); exception when check_violation then denied := true; end;
  assert denied, 'not even directly';
  denied := false;
  begin update public.team_members set role = 'support' where user_id = pg_temp.id('owner'); exception when check_violation then denied := true; end;
  assert denied, 'the table itself refuses';
  -- An invited owner without an authenticator does not count as a second owner.
  insert into public.team_members (user_id, role, status) values (pg_temp.id('member2'), 'owner', 'active');
  assert public.account_deletion_blocked(pg_temp.id('owner')), 'an owner who cannot get in does not count';
  delete from public.team_members where user_id = pg_temp.id('member2');
end $$;

-- 8. Resetting an authenticator: access ends, the work is tracked, run once, and can be retried.
set local role authenticated;
do $$ declare v_op uuid; r jsonb; begin
  perform pg_temp.login('owner');
  assert pg_temp.code('select public.admin_reset_authenticator(pg_temp.id(''owner''),''Lost my phone'')') = 'invalid', 'not your own';
  r := public.admin_reset_authenticator(pg_temp.id('moderator'), 'Lost their phone');
  v_op := (r -> 'operations' ->> 0)::uuid;
  perform set_config('test.op', v_op::text, true);
  perform pg_temp.login('moderator'); assert pg_temp.code('select public.admin_activity()') = 'not_found', 'access ends at once';
  assert pg_temp.code(format('select public.admin_claim_operation(%L)', v_op)) = 'not_found', 'they cannot run it';
  perform pg_temp.login('support');
  assert pg_temp.code(format('select public.admin_claim_operation(%L)', v_op)) = 'not_allowed', 'nor can support';
  perform pg_temp.login('owner');
  assert pg_temp.code(format('select public.admin_claim_operation(%L)', v_op)) = 'ok', 'the owner can';
  assert pg_temp.code(format('select public.admin_claim_operation(%L)', v_op)) = 'running', 'not twice at the same time';
end $$;
set local role service_role;
do $$ declare v_op uuid := current_setting('test.op')::uuid; begin
  assert public.admin_operation_work(v_op) ->> 'kind' = 'reset_authenticator', 'the server reads the work';
  perform public.admin_finish_operation(v_op, '00000000-0000-0000-0000-00000000ad01', false, 'service did not answer');
end $$;
set local role authenticated;
do $$ declare v_op uuid := current_setting('test.op')::uuid; begin
  perform pg_temp.login('owner');
  assert jsonb_array_length(public.admin_open_operations()) = 1, 'failed work is listed';
  assert pg_temp.code(format('select public.admin_claim_operation(%L)', v_op)) = 'ok', 'and can be tried again';
end $$;
set local role service_role;
do $$ begin perform public.admin_finish_operation(current_setting('test.op')::uuid, '00000000-0000-0000-0000-00000000ad01', true); end $$;
set local role authenticated;
do $$ begin
  perform pg_temp.login('owner');
  assert (public.admin_claim_operation(current_setting('test.op')::uuid) ->> 'already_done')::boolean, 'done work does not run again';
end $$;

-- The person and the other owner were told, and only they can read and confirm it.
do $$ declare n record; begin
  perform pg_temp.login('moderator');
  assert (select count(*) from public.my_notices()) = 1, 'the person is told';
  select * into n from public.my_notices();
  perform pg_temp.login('member2');
  assert (select count(*) from public.my_notices()) = 0, 'others see nothing';
  perform public.confirm_notice(n.id);
  perform pg_temp.login('moderator');
  assert (select count(*) from public.my_notices()) = 1, 'and cannot confirm it for them';
  perform public.confirm_notice(n.id);
  assert (select count(*) from public.my_notices()) = 0, 'a confirmed notice does not return';
end $$;

-- 9. The log: complete, private to its author except for owners, and impossible to change.
do $$ declare a jsonb; begin
  perform pg_temp.login('owner');
  a := public.admin_activity();
  assert (select count(*) from jsonb_array_elements(a) e where e ->> 'action' = 'reset_authenticator' and e ->> 'result' <> 'refused') = 3, 'started, failed and done are all there';
  assert exists (select 1 from jsonb_array_elements(a) e where e ->> 'result' = 'refused' and e ->> 'actor_username' = 't_moderator'), 'refused attempts are there';
  assert exists (select 1 from jsonb_array_elements(a) e where e ->> 'reason' = 'Left the company' and e ->> 'target_username' = 't_member' and e ->> 'actor_role' = 'owner'), 'with who, whom and why';
  assert jsonb_array_length(public.admin_activity(p_action => 'change_role', p_result => 'done')) = 1, 'filters work';
  perform pg_temp.login('support');
  a := public.admin_activity();
  assert jsonb_array_length(a) > 0 and not exists (select 1 from jsonb_array_elements(a) e where e ->> 'actor_username' <> 't_support'), 'others see only their own';
end $$;
reset role;
do $$ declare denied int := 0; n int; begin
  begin update public.admin_log set reason = 'changed'; exception when insufficient_privilege then denied := denied + 1; end;
  begin delete from public.admin_log; exception when insufficient_privilege then denied := denied + 1; end;
  begin truncate public.admin_log; exception when insufficient_privilege then denied := denied + 1; end;
  assert denied = 3, 'no change, delete or truncate, even for the database owner';
  select count(*) into n from public.admin_log where target_username = 't_member';
  delete from auth.users where id = pg_temp.id('member');
  assert n > 0 and (select count(*) from public.admin_log where target_username = 't_member') = n, 'entries survive account deletion';
end $$;

-- 10. The first owner: once, exact name, server key only.
set local session_replication_role = replica;
delete from public.team_members;
set local session_replication_role = origin;
set local role service_role;
do $$ declare denied boolean := false; begin
  assert not public.admin_has_owner(), 'no owner yet';
  begin perform public.admin_bootstrap_owner('T_Member2'); exception when no_data_found then denied := true; end;
  assert denied, 'the name must match exactly';
  perform public.admin_bootstrap_owner('t_member2');
  denied := false;
  begin perform public.admin_bootstrap_owner('t_support'); exception when unique_violation then denied := true; end;
  assert denied, 'only once';
end $$;
set local role authenticated;
do $$ begin
  perform pg_temp.login('member2', 'aal1'); assert public.admin_session() ->> 'state' = 'code', 'they still need their authenticator';
  perform pg_temp.login('member2'); assert pg_temp.code('select public.admin_team()') = 'not_found', 'and its first code';
  assert (public.admin_confirm_authenticator() ->> 'ok')::boolean and pg_temp.code('select public.admin_team()') = 'ok', 'then they are the owner';
end $$;
rollback;
