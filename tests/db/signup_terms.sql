-- Sign-up terms: the date is recorded at email sign-up, and accounts created without it
-- (Continue with Google) must confirm once. Members can only confirm for themselves.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ticked@example.test','{"name":"Ticked","terms_accepted":true}',now(),now()),
 ('00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','google@example.test','{"full_name":"Google User"}',now(),now()),
 ('00000000-0000-0000-0000-0000000000c3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','other@example.test','{"terms_accepted":"no"}',now(),now()),
 ('00000000-0000-0000-0000-0000000000d4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','older@example.test','{}',now(),now());
delete from public.user_private_details where user_id = '00000000-0000-0000-0000-0000000000d4';
insert into public.user_private_details (user_id) values ('00000000-0000-0000-0000-0000000000d4');

do $$ begin
  assert (select terms_accepted_at is not null and not terms_required from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000a1'), 'ticked sign-up records the date';
  assert (select terms_accepted_at is null and terms_required from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000b2'), 'Google sign-up must confirm';
  assert (select terms_accepted_at is null and terms_required from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000c3'), 'any value other than true does not count';
  assert (select terms_accepted_at is null and not terms_required from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000d4'), 'rows not created by sign-up are not asked';
end $$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}',true);
select public.confirm_signup_terms();
do $$ begin
  assert (select terms_accepted_at = now() and not terms_required from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000b2'), 'confirming records the database time';
  assert (select count(*) from public.user_private_details) = 1, 'a member cannot read who else agreed';
end $$;

-- Confirming again keeps the original date.
update public.user_private_details set terms_accepted_at = '2026-01-01' where user_id='00000000-0000-0000-0000-0000000000b2';
select public.confirm_signup_terms();
do $$ begin
  assert (select terms_accepted_at = '2026-01-01' from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000b2'), 'the first date is kept';
end $$;

reset role;
do $$ begin
  assert (select terms_required from public.user_private_details where user_id='00000000-0000-0000-0000-0000000000c3'), 'confirming does not affect other members';
  assert not has_function_privilege('anon', 'public.confirm_signup_terms()', 'execute'), 'signed-out visitors cannot confirm';
end $$;
select 'signup_terms: all assertions passed';
rollback;
