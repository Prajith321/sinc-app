-- SINC: links and code in posts, story files for the team, requests for the verified badge.

-- ── Links and code ──────────────────────────────────────────────────────────

/* The website offered both, but there was nowhere to keep them: a link was saved as a picture and code was dropped. */
ALTER TABLE public.posts
  ADD COLUMN link_url text CONSTRAINT posts_link_url_check CHECK (link_url ~* '^https?://[^[:space:]]+$' AND char_length(link_url) <= 2048),
  ADD COLUMN code_snippet text CONSTRAINT posts_code_snippet_check CHECK (char_length(code_snippet) BETWEEN 1 AND 20000),
  ADD COLUMN code_language text CONSTRAINT posts_code_language_check CHECK (code_language ~ '^[a-z0-9+#-]{1,30}$');

CREATE TRIGGER posts_reject_blocked_terms_link BEFORE INSERT OR UPDATE OF link_url ON public.posts
  FOR EACH ROW WHEN (NEW.link_url IS NOT NULL) EXECUTE FUNCTION public.reject_blocked_terms('link_url');
CREATE TRIGGER posts_reject_blocked_terms_code BEFORE INSERT OR UPDATE OF code_snippet ON public.posts
  FOR EACH ROW WHEN (NEW.code_snippet IS NOT NULL) EXECUTE FUNCTION public.reject_blocked_terms('code_snippet');

/* The team reads everything a post says, so also its link and code. */
CREATE OR REPLACE FUNCTION admin_private.content_of(p_type text, p_id uuid)
RETURNS TABLE (user_id uuid, body text, created_at timestamptz, place text) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.user_id, concat_ws(E'\n\n', nullif(p.content, ''), p.link_url, p.code_snippet), p.created_at, NULL::text FROM public.posts p WHERE p_type = 'post' AND p.id = p_id
  UNION ALL SELECT c.user_id, c.content, c.created_at, NULL FROM public.post_comments c WHERE p_type = 'comment' AND c.id = p_id
  UNION ALL SELECT m.sender_id, m.content, m.created_at, NULL FROM public.messages m WHERE p_type = 'message' AND m.id = p_id AND m.kind = 'text' AND m.deleted_at IS NULL
  UNION ALL SELECT d.user_id, d.content, d.created_at, d.domain_id || ' / ' || d.channel_id FROM public.domain_messages d WHERE p_type = 'domain_message' AND d.id = p_id
  UNION ALL SELECT u.user_id, u.content, u.created_at, NULL FROM public.updates u WHERE p_type = 'update' AND u.id = p_id
  UNION ALL SELECT r.id, concat_ws(E'\n', nullif(r.name, ''), nullif(r.role, ''), nullif(r.bio, ''), nullif(r.portfolio_url, ''), nullif(r.github_url, ''), nullif(r.linkedin_url, ''),
      CASE WHEN r.other_links IS NOT NULL AND to_jsonb(r.other_links) NOT IN ('[]'::jsonb, '{}'::jsonb, '""'::jsonb) THEN to_jsonb(r.other_links)::text END), r.created_at, NULL
    FROM public.profiles r WHERE p_type = 'profile' AND r.id = p_id;
$$;

-- ── Files the team can open ─────────────────────────────────────────────────

/* The bucket and path of one of our own files. Stories and posts keep the path itself; without it the team could not
   see the picture of a reported story, and removing the story left the file behind. */
CREATE OR REPLACE FUNCTION admin_private.storage_place(p_url text)
RETURNS TABLE (bucket text, path text) LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT m[1], m[2] FROM regexp_match(p_url, '/storage/v1/object/(?:public/|sign/|authenticated/)?([a-z-]+)/([^?#]+)') m WHERE m IS NOT NULL
  UNION ALL SELECT 'post-media', p_url WHERE p_url LIKE 'posts/%'
  UNION ALL SELECT 'updates-media', p_url WHERE p_url LIKE 'updates/%';
$$;

-- ── Requests for the verified badge ─────────────────────────────────────────

/* A member asks once at a time and cannot fill in the answer. */
CREATE UNIQUE INDEX verification_requests_one_pending ON public.verification_requests (user_id) WHERE status = 'pending';
ALTER POLICY verification_requests_owner_insert ON public.verification_requests
  WITH CHECK ((SELECT auth.uid()) = user_id AND status = 'pending' AND document_url IS NULL AND notes IS NULL);
