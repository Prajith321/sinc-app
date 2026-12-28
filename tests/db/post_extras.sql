-- Links and code in posts, what the team sees of them, and the files of a reported story.
begin;
--include admin_setup.inc
create function pg_temp.try(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return sqlstate; end $$;
insert into public.moderation_blocked_terms (term, category) values ('qaforbidden', 'other');
set local role authenticated;
do $$ begin
  perform pg_temp.login('member');
  assert pg_temp.try($q$insert into public.posts (id, user_id, content, link_url, code_snippet, code_language) values ('55555555-5555-5555-5555-555555555501', auth.uid(), '', 'https://example.org/a?b=1', E'const a = 1;\nconst b = 2;', 'javascript')$q$) = 'ok', 'a link and code';
  assert pg_temp.try($q$insert into public.posts (user_id, content, link_url) values (auth.uid(), 'x', 'javascript:alert(1)')$q$) = '23514', 'a script address';
  assert pg_temp.try($q$insert into public.posts (user_id, content, link_url) values (auth.uid(), 'x', 'https://a b')$q$) = '23514', 'a space in it';
  assert pg_temp.try($q$insert into public.posts (user_id, content, code_snippet) values (auth.uid(), 'x', repeat('a', 20001))$q$) = '23514', 'too much code';
  assert pg_temp.try($q$insert into public.posts (user_id, content, code_snippet, code_language) values (auth.uid(), 'x', 'a', '<b>')$q$) = '23514', 'a language with markup';
  assert pg_temp.try($q$insert into public.posts (user_id, content, link_url) values (auth.uid(), 'x', 'https://example.org/qaforbidden')$q$) <> 'ok', 'a blocked word in the link';
  assert pg_temp.try($q$insert into public.posts (user_id, content, code_snippet) values (auth.uid(), 'x', '// qaforbidden')$q$) <> 'ok', 'a blocked word in the code';
end $$;
reset role;
do $$ begin
  assert (select body from admin_private.content_of('post', '55555555-5555-5555-5555-555555555501')) like E'https://example.org/a?b=1\n\nconst a%', 'the team reads both';
  assert (select bucket || ':' || path from admin_private.storage_place('updates/u/1.jpg')) = 'updates-media:updates/u/1.jpg', 'a story path';
  assert (select bucket || ':' || path from admin_private.storage_place('posts/u/p/1.jpg')) = 'post-media:posts/u/p/1.jpg', 'a post path';
  assert (select bucket || ':' || path from admin_private.storage_place('https://x.supabase.co/storage/v1/object/public/post-media/posts/u/1.jpg?t=1')) = 'post-media:posts/u/1.jpg', 'an earlier full address';
  assert not exists (select 1 from admin_private.storage_place('https://elsewhere.test/posts/u/1.jpg')), 'not one of our files';
end $$;
rollback;
