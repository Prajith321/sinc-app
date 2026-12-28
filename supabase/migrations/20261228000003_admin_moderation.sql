-- Admin area, part 2: suspensions that hold everywhere, reports, warnings, removals and blocked words.

-- 1. A suspended member cannot write ---------------------------------------------------------------
--
-- Triggers do the work, because they also run inside the SECURITY DEFINER messaging functions.
-- They look only at the signed-in member (auth.uid()) and the suspensions table: there is no setting
-- that switches them off. Deleting one's own things, reports, blocks and settings stay possible.

CREATE FUNCTION admin_private.suspension_error(p_user_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_ends timestamptz;
BEGIN
  SELECT s.ends_at INTO v_ends FROM public.member_suspensions s
  WHERE s.user_id = p_user_id AND s.closed_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now());
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- P0001 and a short text: the published apps show exactly these words.
  RAISE EXCEPTION '%', CASE WHEN v_ends IS NULL
      THEN 'Your account is permanently suspended. Contact contact@sincommunity.in.'
      ELSE 'Your account is suspended until ' || to_char(v_ends AT TIME ZONE 'UTC', 'FMDD Mon YYYY') || '. You can still read, report and block.' END
    USING ERRCODE = 'P0001', HINT = 'suspended';
END;
$$;

CREATE FUNCTION admin_private.reject_suspended()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    PERFORM admin_private.suspension_error(auth.uid());
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

/* Profiles: settings stay open, and so does clearing something. Adding or changing public details does not. */
CREATE FUNCTION admin_private.reject_suspended_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_settings text[] := '{is_private,appearance,updated_at,onboarding_completed,profile_setup_completed_steps,community_terms_accepted_at}';
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_suspended(auth.uid()) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- An upsert of an existing profile is judged by the update that follows.
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN RETURN NEW; END IF;
  ELSIF jsonb_strip_nulls(to_jsonb(NEW) - v_settings) <@ to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  PERFORM admin_private.suspension_error(auth.uid());
  RETURN NEW;
END;
$$;

/* Groups: a suspended member may leave, and the group then still gets an admin. Nothing else. */
CREATE FUNCTION admin_private.reject_suspended_group_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me uuid := auth.uid();
BEGIN
  IF v_me IS NULL THEN
    NULL;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.user_id <> v_me THEN PERFORM admin_private.suspension_error(v_me); END IF;
  ELSIF public.is_member_of(NEW.conversation_id, v_me) THEN
    PERFORM admin_private.suspension_error(v_me);
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['posts', 'post_media', 'post_comments', 'post_likes', 'post_shares', 'updates', 'domain_messages', 'user_domains',
    'message_reactions', 'verification_requests', 'profile_achievements', 'profile_certifications', 'profile_education', 'profile_experience',
    'profile_item_updates', 'profile_projects'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION admin_private.reject_suspended()', t || '_block_suspended', t);
  END LOOP;
END;
$$;
CREATE TRIGGER follow_requests_block_suspended BEFORE INSERT ON public.follow_requests
  FOR EACH ROW EXECUTE FUNCTION admin_private.reject_suspended();
CREATE TRIGGER follow_requests_block_suspended_accept BEFORE UPDATE ON public.follow_requests
  FOR EACH ROW WHEN (NEW.status <> 'rejected') EXECUTE FUNCTION admin_private.reject_suspended();
-- 'system' lines ("… left the group") are written only by the group functions, whose own changes are checked below.
CREATE TRIGGER messages_block_suspended BEFORE INSERT ON public.messages
  FOR EACH ROW WHEN (NEW.kind = 'text') EXECUTE FUNCTION admin_private.reject_suspended();
CREATE TRIGGER messages_block_suspended_edit BEFORE UPDATE OF content, attachments ON public.messages
  FOR EACH ROW WHEN (NEW.deleted_at IS NULL) EXECUTE FUNCTION admin_private.reject_suspended();
CREATE TRIGGER conversations_block_suspended BEFORE INSERT ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION admin_private.reject_suspended();
CREATE TRIGGER conversations_block_suspended_rename BEFORE UPDATE OF name ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION admin_private.reject_suspended();
CREATE TRIGGER conversation_members_block_suspended BEFORE INSERT ON public.conversation_members
  FOR EACH ROW EXECUTE FUNCTION admin_private.reject_suspended();
CREATE TRIGGER conversation_members_block_suspended_change BEFORE DELETE OR UPDATE OF role ON public.conversation_members
  FOR EACH ROW EXECUTE FUNCTION admin_private.reject_suspended_group_change();
CREATE TRIGGER profiles_block_suspended BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION admin_private.reject_suspended_profile();

/* For access rules. Says nothing about anyone but the caller. */
CREATE FUNCTION public.not_suspended()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT public.is_suspended(auth.uid());
$$;

-- A second lock on direct writes, and the only one possible on files and live channels.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['posts', 'post_comments', 'post_likes', 'post_shares', 'follow_requests', 'messages', 'updates', 'domain_messages', 'notifications'] LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.not_suspended()))', t || '_insert_not_suspended', t);
  END LOOP;
END;
$$;
CREATE POLICY uploads_not_suspended ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.not_suspended()));
CREATE POLICY upload_changes_not_suspended ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.not_suspended()));
CREATE POLICY chat_topics_send_not_suspended ON realtime.messages AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.not_suspended()));

/* The caller's own suspension, for the notice page. No row when there is none. */
CREATE FUNCTION public.my_suspension()
RETURNS TABLE (reason text, ends_at timestamptz, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.reason, s.ends_at, s.created_at FROM public.member_suspensions s
  WHERE s.user_id = auth.uid() AND s.closed_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now());
$$;

-- 2. Reports: waiting for an owner, and raised by the team --------------------------------------------

ALTER TABLE public.content_reports
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'member' CHECK (origin IN ('member', 'support', 'moderator')),
  -- The team member who raised it. Never set on a report from a member.
  ADD COLUMN IF NOT EXISTS raised_by uuid;
ALTER TABLE public.content_reports DROP CONSTRAINT content_reports_status_check;
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_status_check
  CHECK (status IN ('open', 'reviewing', 'escalated', 'actioned', 'dismissed'));
CREATE INDEX IF NOT EXISTS content_reports_undecided_idx ON public.content_reports (created_at) WHERE status IN ('open', 'reviewing', 'escalated');
CREATE INDEX IF NOT EXISTS content_reports_decided_idx ON public.content_reports (reviewed_at DESC, target_id DESC) WHERE status IN ('actioned', 'dismissed');
CREATE INDEX IF NOT EXISTS content_reports_raised_idx ON public.content_reports (raised_by, created_at DESC) WHERE raised_by IS NOT NULL;

/* As before, except that a report without a reporter is the team's own. Members cannot use that:
   the insert policy asks for their own id as the reporter, and runs after this. */
CREATE OR REPLACE FUNCTION public.content_reports_before_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_me uuid := auth.uid();
  v_owner uuid;
  v_visible boolean := false;
BEGIN
  IF v_me IS NULL THEN
    IF coalesce(auth.role(), '') = 'service_role' OR session_user = 'postgres' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Sign in to report content' USING ERRCODE = '42501';
  END IF;

  IF NEW.reporter_id IS NULL AND NEW.origin <> 'member' AND NEW.raised_by = v_me THEN
    RETURN NEW;
  END IF;

  NEW.origin := 'member';
  NEW.raised_by := NULL;
  NEW.reporter_id := v_me;
  NEW.status := 'open';
  NEW.resolution_note := NULL;
  NEW.reviewed_at := NULL;
  NEW.created_at := now();
  NEW.details := NULLIF(btrim(NEW.details), '');

  IF NEW.target_type = 'post' THEN
    SELECT p.user_id INTO v_owner FROM public.posts p WHERE p.id = NEW.target_id;
    v_visible := v_owner IS NOT NULL AND public.can_view_post(v_me, NEW.target_id);
  ELSIF NEW.target_type = 'comment' THEN
    SELECT c.user_id, public.can_view_post(v_me, c.post_id) INTO v_owner, v_visible
    FROM public.post_comments c WHERE c.id = NEW.target_id;
  ELSIF NEW.target_type = 'profile' THEN
    SELECT pr.id INTO v_owner FROM public.profiles pr WHERE pr.id = NEW.target_id;
    v_visible := v_owner IS NOT NULL;
  ELSIF NEW.target_type = 'message' THEN
    SELECT m.sender_id, public.is_member_of(m.conversation_id, v_me) INTO v_owner, v_visible
    FROM public.messages m WHERE m.id = NEW.target_id;
  ELSIF NEW.target_type = 'domain_message' THEN
    SELECT d.user_id INTO v_owner FROM public.domain_messages d WHERE d.id = NEW.target_id;
    v_visible := v_owner IS NOT NULL;
  ELSIF NEW.target_type = 'update' THEN
    SELECT u.user_id, (u.expires_at > now() AND public.can_view_user_content(v_me, u.user_id))
    INTO v_owner, v_visible
    FROM public.updates u WHERE u.id = NEW.target_id;
  END IF;

  IF v_owner IS NULL OR NOT coalesce(v_visible, false) THEN
    RAISE EXCEPTION 'That content is not available to report' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner = v_me THEN
    RAISE EXCEPTION 'You cannot report your own content' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.content_reports r
      WHERE r.reporter_id = v_me AND r.created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'Too many reports. Try again later.' USING ERRCODE = '54000';
  END IF;

  NEW.target_user_id := v_owner;
  RETURN NEW;
END;
$$;

/* A story that is waiting for an owner is kept too. */
CREATE OR REPLACE FUNCTION public.purge_expired_updates()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM public.updates u
  WHERE u.expires_at < now() - interval '1 day'
    AND NOT EXISTS (
      SELECT 1 FROM public.content_reports r
      WHERE r.target_type = 'update' AND r.target_id = u.id AND r.status IN ('open', 'reviewing', 'escalated')
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- 3. The text of removed content, kept 90 days in case the decision is questioned ---------------------

CREATE TABLE public.removed_content (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type text NOT NULL,
  content_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text,
  -- Files are deleted for good; only how many there were is kept.
  file_count integer NOT NULL DEFAULT 0,
  removed_by uuid,
  removed_at timestamptz NOT NULL DEFAULT now(),
  delete_after timestamptz NOT NULL DEFAULT now() + interval '90 days'
);
CREATE INDEX removed_content_content_idx ON public.removed_content (content_id, removed_at DESC);
CREATE INDEX removed_content_user_idx ON public.removed_content (user_id);
CREATE INDEX removed_content_delete_after_idx ON public.removed_content (delete_after);
ALTER TABLE public.removed_content ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.removed_content FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.removed_content IS 'Text of content the team removed. Deleted after 90 days by purge_removed_content().';

CREATE FUNCTION public.purge_removed_content()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM public.removed_content WHERE delete_after < now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('purge-removed-content', '43 3 * * *', 'SELECT public.purge_removed_content()');
  END IF;
END;
$$;

-- 4. Reading reported content -------------------------------------------------------------------------

/* The bucket and path in one of our own file addresses. */
CREATE FUNCTION admin_private.storage_place(p_url text)
RETURNS TABLE (bucket text, path text) LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT m[1], m[2] FROM regexp_match(p_url, '/storage/v1/object/(?:public/|sign/|authenticated/)?([a-z-]+)/([^?#]+)') m WHERE m IS NOT NULL;
$$;

/* The files of one item. Addresses in posts, stories and profiles were typed by the member, so a file counts
   only when it exists and lies in the author's own folder: nobody can point the team at someone else's file. */
CREATE FUNCTION admin_private.content_files(p_type text, p_id uuid)
RETURNS TABLE (n bigint, bucket text, path text, name text, mime text) LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH named AS (
    SELECT pl.bucket, pl.path, a.user_id FROM (
      SELECT p.user_id, u.url FROM public.posts p, unnest(ARRAY[p.image_url, p.video_url] || ARRAY(SELECT media_url FROM public.post_media WHERE post_id = p.id)) u(url)
        WHERE p_type = 'post' AND p.id = p_id
      UNION ALL SELECT s.user_id, s.media_url FROM public.updates s WHERE p_type = 'update' AND s.id = p_id
      UNION ALL SELECT r.id, u.url FROM public.profiles r, unnest(ARRAY[r.avatar_url, r.professional_photo_url]) u(url) WHERE p_type = 'profile' AND r.id = p_id
    ) a, admin_private.storage_place(a.url) pl
    WHERE pl.bucket = ANY (CASE p_type WHEN 'post' THEN ARRAY['post-media'] WHEN 'update' THEN ARRAY['updates-media', 'post-media'] ELSE ARRAY['avatars', 'post-media'] END)
    UNION
    SELECT 'post-media', o.name, p.user_id FROM public.posts p JOIN storage.objects o
      ON o.bucket_id = 'post-media' AND o.name LIKE 'posts/' || p.user_id || '/' || p.id || '/%' WHERE p_type = 'post' AND p.id = p_id
  ), files AS (
    SELECT o.bucket_id AS bucket, o.name AS path, NULL::text AS label, o.metadata ->> 'mimetype' AS mime
    FROM named x JOIN storage.objects o ON o.bucket_id = x.bucket AND o.name = x.path AND o.name LIKE '%/' || x.user_id || '/%'
    UNION ALL
    SELECT 'chat-attachments', i ->> 'path', i ->> 'name', i ->> 'mime'
    FROM public.messages m, jsonb_array_elements(m.attachments) i
    WHERE p_type = 'message' AND m.id = p_id AND i ->> 'path' LIKE m.conversation_id || '/' || m.sender_id || '/%'
  )
  SELECT row_number() OVER (ORDER BY f.bucket, f.path) - 1, f.bucket, f.path, coalesce(f.label, regexp_replace(f.path, '^.*/', '')), coalesce(f.mime, 'application/octet-stream')
  FROM files f;
$$;

/* Author, words and time of one item. No row when it no longer exists. */
CREATE FUNCTION admin_private.content_of(p_type text, p_id uuid)
RETURNS TABLE (user_id uuid, body text, created_at timestamptz, place text) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.user_id, p.content, p.created_at, NULL::text FROM public.posts p WHERE p_type = 'post' AND p.id = p_id
  UNION ALL SELECT c.user_id, c.content, c.created_at, NULL FROM public.post_comments c WHERE p_type = 'comment' AND c.id = p_id
  UNION ALL SELECT m.sender_id, m.content, m.created_at, NULL FROM public.messages m WHERE p_type = 'message' AND m.id = p_id AND m.kind = 'text' AND m.deleted_at IS NULL
  UNION ALL SELECT d.user_id, d.content, d.created_at, d.domain_id || ' / ' || d.channel_id FROM public.domain_messages d WHERE p_type = 'domain_message' AND d.id = p_id
  UNION ALL SELECT u.user_id, u.content, u.created_at, NULL FROM public.updates u WHERE p_type = 'update' AND u.id = p_id
  UNION ALL SELECT r.id, concat_ws(E'\n', nullif(r.name, ''), nullif(r.role, ''), nullif(r.bio, ''), nullif(r.portfolio_url, ''), nullif(r.github_url, ''), nullif(r.linkedin_url, ''),
      CASE WHEN r.other_links IS NOT NULL AND to_jsonb(r.other_links) NOT IN ('[]'::jsonb, '{}'::jsonb, '""'::jsonb) THEN to_jsonb(r.other_links)::text END), r.created_at, NULL
    FROM public.profiles r WHERE p_type = 'profile' AND r.id = p_id;
$$;

CREATE FUNCTION admin_private.person(p_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', p.id, 'username', p.username, 'name', p.name, 'avatar_url', p.avatar_url, 'on_team', admin_private.is_team(p.id))
  FROM public.profiles p WHERE p.id = p_user_id;
$$;

CREATE FUNCTION admin_private.current_suspension(p_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('reason', s.reason, 'created_at', s.created_at, 'ends_at', s.ends_at, 'by', admin_private.username_of(s.created_by), 'by_owner', s.created_by_role = 'owner')
  FROM public.member_suspensions s
  WHERE s.user_id = p_user_id AND s.closed_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now());
$$;

/* What the team decided about a member before, newest first. */
CREATE FUNCTION admin_private.member_history(p_user_id uuid, p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM (
    SELECT l.id, l.created_at, l.action, l.reason, l.actor_username, l.details - 'content_id' - 'operation' AS details
    FROM public.admin_log l
    WHERE l.target_id = p_user_id AND l.result = 'done'
      AND l.action IN ('no_violation', 'remove_content', 'warn_member', 'suspend_member', 'lift_suspension', 'ban_member', 'ask_owner', 'pass_to_moderator')
    ORDER BY l.created_at DESC LIMIT p_limit
  ) x;
$$;

/* One line per reported item. p_tab: waiting (oldest first), owner, or completed (newest first, 50 at a time). */
CREATE FUNCTION public.admin_reports(p_tab text, p_before timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_items jsonb;
  v_counts jsonb;
BEGIN
  PERFORM admin_private.require('view_reports');
  PERFORM admin_private.limit_reads('reports', 120);
  IF p_tab = 'completed' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at DESC, x.target_id DESC), '[]'::jsonb) INTO v_items FROM (
      SELECT g.*, admin_private.person(g.user_id) AS person,
        (SELECT jsonb_agg(l.action ORDER BY l.created_at) FROM public.admin_log l
          WHERE l.details ->> 'content_id' = g.target_id::text AND l.result = 'done' AND l.created_at BETWEEN g.at AND g.at + interval '30 seconds') AS decisions,
        (SELECT l.actor_username FROM public.admin_log l
          WHERE l.details ->> 'content_id' = g.target_id::text AND l.created_at BETWEEN g.at AND g.at + interval '30 seconds' ORDER BY l.created_at LIMIT 1) AS decided_by
      FROM (
        SELECT r.target_type, r.target_id, r.reviewed_at AS at, max(r.target_user_id::text)::uuid AS user_id, count(*) AS reports,
          array_agg(DISTINCT r.reason) AS reasons, bool_or(r.origin <> 'member') AS from_team, max(r.status) AS status
        FROM public.content_reports r
        WHERE r.status IN ('actioned', 'dismissed') AND r.reviewed_at IS NOT NULL
          AND (p_before IS NULL OR (r.reviewed_at, r.target_id) < (p_before, p_before_id))
        GROUP BY r.reviewed_at, r.target_type, r.target_id
        ORDER BY r.reviewed_at DESC, r.target_id DESC LIMIT 50
      ) g
    ) x;
  ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at, x.target_id), '[]'::jsonb) INTO v_items FROM (
      SELECT g.*, admin_private.person(g.user_id) AS person,
        -- A private message is shown only when the report is opened.
        CASE WHEN g.target_type <> 'message' THEN (SELECT left(c.body, 160) FROM admin_private.content_of(g.target_type, g.target_id) c) END AS excerpt,
        (SELECT count(*) FROM public.admin_log l WHERE l.target_id = g.user_id AND l.result = 'done'
          AND l.action IN ('remove_content', 'warn_member', 'suspend_member', 'ban_member')) AS earlier_actions,
        (SELECT jsonb_build_object('by', l.actor_username, 'note', l.reason) FROM public.admin_log l
          WHERE g.escalated AND l.details ->> 'content_id' = g.target_id::text AND l.action = 'ask_owner' AND l.result = 'done' ORDER BY l.created_at DESC LIMIT 1) AS asked
      FROM (
        SELECT r.target_type, r.target_id, min(r.created_at) AS at, max(r.target_user_id::text)::uuid AS user_id, count(*) AS reports,
          array_agg(DISTINCT r.reason) AS reasons, bool_or(r.origin <> 'member') AS from_team, bool_or(r.status = 'escalated') AS escalated
        FROM public.content_reports r
        WHERE r.status IN ('open', 'reviewing', 'escalated')
        GROUP BY r.target_type, r.target_id
      ) g
      WHERE g.escalated = (p_tab = 'owner') AND (p_before IS NULL OR (g.at, g.target_id) > (p_before, p_before_id))
      ORDER BY g.at, g.target_id LIMIT 50
    ) x;
  END IF;
  SELECT jsonb_build_object('waiting', count(*) FILTER (WHERE NOT g.escalated), 'late', count(*) FILTER (WHERE NOT g.escalated AND g.at < now() - interval '24 hours'),
    'owner', count(*) FILTER (WHERE g.escalated)) INTO v_counts
  FROM (
    SELECT min(r.created_at) AS at, bool_or(r.status = 'escalated') AS escalated FROM public.content_reports r
    WHERE r.status IN ('open', 'reviewing', 'escalated') GROUP BY r.target_type, r.target_id
  ) g;
  RETURN jsonb_build_object('items', v_items, 'counts', v_counts);
END;
$$;

/* One reported item: exactly that item, why it was reported, and what was decided about its author before.
   For a private message that is the one message, never the conversation around it. */
CREATE FUNCTION public.admin_report(p_type text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid;
  v_role text;
BEGIN
  PERFORM admin_private.require('view_reports');
  PERFORM admin_private.limit_reads('reports', 120);
  IF NOT EXISTS (SELECT 1 FROM public.content_reports WHERE target_type = p_type AND target_id = p_id) THEN
    RAISE EXCEPTION 'This report does not exist' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  SELECT max(target_user_id::text)::uuid INTO v_user FROM public.content_reports WHERE target_type = p_type AND target_id = p_id;
  v_role := admin_private.caller_role();
  RETURN jsonb_build_object(
    'target_type', p_type, 'target_id', p_id, 'person', admin_private.person(v_user),
    'content', (
      SELECT jsonb_build_object('body', c.body, 'created_at', c.created_at, 'place', c.place,
        'files', (SELECT coalesce(jsonb_agg(jsonb_build_object('n', f.n, 'name', f.name, 'mime', f.mime) ORDER BY f.n), '[]'::jsonb) FROM admin_private.content_files(p_type, p_id) f))
      FROM admin_private.content_of(p_type, p_id) c),
    'removed', (
      SELECT jsonb_build_object('body', x.body, 'file_count', x.file_count, 'removed_at', x.removed_at, 'by', admin_private.username_of(x.removed_by))
      FROM public.removed_content x WHERE x.content_type = p_type AND x.content_id = p_id ORDER BY x.removed_at DESC LIMIT 1),
    'reports', (
      -- Never who reported it. A report from the team does name the team member.
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'details', r.details, 'created_at', r.created_at, 'status', r.status,
        'origin', r.origin, 'raised_by', admin_private.username_of(r.raised_by)) ORDER BY r.created_at)
      FROM (SELECT * FROM public.content_reports WHERE target_type = p_type AND target_id = p_id ORDER BY created_at DESC LIMIT 100) r),
    'state', (
      SELECT CASE WHEN bool_or(status = 'escalated') THEN 'owner' WHEN bool_or(status IN ('open', 'reviewing')) THEN 'waiting' ELSE 'completed' END
      FROM public.content_reports WHERE target_type = p_type AND target_id = p_id),
    'log', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'created_at', l.created_at, 'action', l.action, 'reason', l.reason, 'by', l.actor_username, 'details', l.details - 'content_id') ORDER BY l.created_at), '[]'::jsonb)
      FROM public.admin_log l WHERE l.details ->> 'content_id' = p_id::text AND l.result = 'done' AND l.action <> 'open_attachment'),
    'suspension', admin_private.current_suspension(v_user),
    'history', admin_private.member_history(v_user, 10)
  );
END;
$$;

/* Asked before a reported file is shown. Opening a private one is logged. */
CREATE FUNCTION public.admin_open_file(p_type text, p_id uuid, p_n integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb := admin_private.refuse('view_reports');
BEGIN
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF admin_private.too_many('files', 120, 60) THEN RETURN admin_private.fail('slow_down'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.content_reports WHERE target_type = p_type AND target_id = p_id)
     OR NOT EXISTS (SELECT 1 FROM admin_private.content_files(p_type, p_id) f WHERE f.n = p_n) THEN
    RETURN admin_private.fail('not_found');
  END IF;
  IF p_type = 'message' THEN
    PERFORM admin_private.write_log('open_attachment', (SELECT sender_id FROM public.messages WHERE id = p_id), NULL,
      jsonb_build_object('content_type', p_type, 'content_id', p_id, 'file', p_n));
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

/* Server only: where that file is. */
CREATE FUNCTION public.admin_file_place(p_type text, p_id uuid, p_n integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('bucket', f.bucket, 'path', f.path, 'mime', f.mime) FROM admin_private.content_files(p_type, p_id) f
  WHERE f.n = p_n AND EXISTS (SELECT 1 FROM public.content_reports WHERE target_type = p_type AND target_id = p_id);
$$;

-- 5. Measures against a member ------------------------------------------------------------------------

/* True when this same request already did this: a double click or a retry must not act twice. */
CREATE FUNCTION admin_private.done_before(p_action text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.admin_log
    WHERE request_id = admin_private.request_id() AND actor_id = auth.uid() AND action = p_action AND result IN ('done', 'started'));
$$;

/* NULL when the caller may take this measure, otherwise the answer to return. Changes nothing but the log. */
CREATE FUNCTION admin_private.measure_problem(p_user_id uuid, p_measure text, p_days integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  s public.member_suspensions;
BEGIN
  IF p_measure IS NULL OR p_measure NOT IN ('warn_member', 'suspend_member', 'ban_member', 'delete_account') THEN
    RETURN admin_private.fail('invalid', 'Choose what to do');
  END IF;
  v_no := admin_private.refuse(p_measure, p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RETURN admin_private.fail('invalid', 'This account no longer exists');
  END IF;
  SELECT * INTO s FROM public.member_suspensions WHERE user_id = p_user_id AND closed_at IS NULL AND (ends_at IS NULL OR ends_at > now());
  IF p_measure = 'suspend_member' THEN
    IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 365 THEN
      RETURN admin_private.fail('invalid', 'Choose 1 to 365 days');
    END IF;
    IF admin_private.caller_role() <> 'owner' THEN
      IF p_days > 30 THEN
        PERFORM admin_private.write_log('suspend_member', p_user_id, NULL, jsonb_build_object('why', 'too_long', 'days', p_days), 'refused');
        RETURN admin_private.fail('not_allowed', 'Moderators can suspend for up to 30 days. Ask an owner for longer.');
      END IF;
      IF s.id IS NOT NULL AND (s.created_by_role = 'owner' OR s.ends_at IS NULL) THEN
        PERFORM admin_private.write_log('suspend_member', p_user_id, NULL, '{"why":"owner_set"}', 'refused');
        RETURN admin_private.fail('not_allowed', 'An owner suspended this member. Only an owner can change that.');
      END IF;
    END IF;
  ELSIF p_measure = 'ban_member' AND s.id IS NOT NULL AND s.ends_at IS NULL THEN
    RETURN admin_private.fail('invalid', 'This member is already suspended permanently');
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION admin_private.suspend(p_user_id uuid, p_reason text, p_ends_at timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.member_suspensions SET closed_at = now(), closed_by = auth.uid(), close_reason = 'Replaced by a new suspension'
  WHERE user_id = p_user_id AND closed_at IS NULL;
  INSERT INTO public.member_suspensions (user_id, reason, created_by, created_by_role, ends_at)
  VALUES (p_user_id, p_reason, auth.uid(), admin_private.caller_role(), p_ends_at);
END;
$$;

/* Carries out a measure that measure_problem() allowed. Returns the server work that belongs to it. */
CREATE FUNCTION admin_private.take_measure(p_user_id uuid, p_measure text, p_reason text, p_days integer, p_details jsonb)
RETURNS uuid[] LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_ends timestamptz;
  v_was_banned boolean := EXISTS (SELECT 1 FROM public.member_suspensions WHERE user_id = p_user_id AND closed_at IS NULL AND ends_at IS NULL);
BEGIN
  IF p_measure = 'warn_member' THEN
    INSERT INTO public.member_notices (user_id, kind, message, content_type, created_by)
    VALUES (p_user_id, 'warning', p_reason, p_details ->> 'content_type', auth.uid());
    PERFORM admin_private.write_log('warn_member', p_user_id, p_reason, p_details);
  ELSIF p_measure = 'suspend_member' THEN
    v_ends := now() + make_interval(days => p_days);
    PERFORM admin_private.suspend(p_user_id, p_reason, v_ends);
    PERFORM admin_private.write_log('suspend_member', p_user_id, p_reason, p_details || jsonb_build_object('days', p_days, 'ends_at', v_ends));
    IF v_was_banned THEN
      RETURN ARRAY[admin_private.add_operation('unblock_login', 'lift_suspension', p_user_id, p_reason)];
    END IF;
  ELSIF p_measure = 'ban_member' THEN
    PERFORM admin_private.suspend(p_user_id, p_reason, NULL);
    PERFORM admin_private.write_log('ban_member', p_user_id, p_reason, p_details);
    RETURN ARRAY[admin_private.add_operation('block_login', 'ban_member', p_user_id, p_reason)];
  ELSE
    -- They cannot write from now on, also if deleting the account has to be tried again.
    PERFORM admin_private.suspend(p_user_id, p_reason, NULL);
    -- Everything else reported about them goes with the account.
    UPDATE public.content_reports SET status = 'actioned', reviewed_at = now()
    WHERE target_user_id = p_user_id AND status IN ('open', 'reviewing', 'escalated');
    RETURN ARRAY[admin_private.add_operation('delete_account', 'delete_account', p_user_id, p_reason, p_details)];
  END IF;
  RETURN '{}';
END;
$$;

/* Takes one item away for everyone and keeps its text for 90 days. Returns the file work, if any. */
CREATE FUNCTION admin_private.remove_item(p_type text, p_id uuid, p_reason text, p_details jsonb, p_notice boolean)
RETURNS uuid[] LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c record;
  v_files jsonb;
BEGIN
  SELECT * INTO STRICT c FROM admin_private.content_of(p_type, p_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', f.bucket, 'path', f.path)), '[]'::jsonb) INTO v_files FROM admin_private.content_files(p_type, p_id) f;
  INSERT INTO public.removed_content (content_type, content_id, user_id, body, file_count, removed_by)
  VALUES (p_type, p_id, c.user_id, c.body, jsonb_array_length(v_files), auth.uid());

  IF p_type = 'post' THEN DELETE FROM public.posts WHERE id = p_id;
  ELSIF p_type = 'comment' THEN DELETE FROM public.post_comments WHERE id = p_id;
  ELSIF p_type = 'domain_message' THEN DELETE FROM public.domain_messages WHERE id = p_id;
  ELSIF p_type = 'update' THEN DELETE FROM public.updates WHERE id = p_id;
  ELSIF p_type = 'message' THEN
    -- The same as when the sender deletes it, so both apps already know how to show it.
    DELETE FROM public.message_reactions WHERE message_id = p_id;
    UPDATE public.messages SET content = '', attachments = '[]'::jsonb, deleted_at = clock_timestamp() WHERE id = p_id;
  ELSE
    UPDATE public.profiles SET bio = '', avatar_url = NULL, professional_photo_url = NULL, portfolio_url = NULL, github_url = NULL, linkedin_url = NULL, other_links = DEFAULT
    WHERE id = p_id;
  END IF;

  IF p_notice THEN
    INSERT INTO public.member_notices (user_id, kind, message, content_type, created_by) VALUES (c.user_id, 'content_removed', p_reason, p_type, auth.uid());
  END IF;
  PERFORM admin_private.write_log('remove_content', c.user_id, p_reason, p_details);
  IF v_files <> '[]'::jsonb THEN
    RETURN ARRAY[admin_private.add_operation('delete_files', 'remove_content', c.user_id, p_reason, jsonb_build_object('files', v_files))];
  END IF;
  RETURN '{}';
END;
$$;

/* One decision for every undecided report about one item: all of it is saved, or none of it. */
CREATE FUNCTION public.admin_decide_report(p_type text, p_id uuid, p_decision text, p_reason text, p_remove boolean DEFAULT false, p_days integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_reason text := admin_private.clean_reason(p_reason);
  v_user uuid;
  v_count integer;
  v_escalated boolean;
  v_remove boolean := p_decision = 'remove_content' OR coalesce(p_remove, false);
  v_details jsonb;
  v_operations uuid[] := '{}';
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('no_violation', 'ask_owner', 'remove_content', 'warn_member', 'suspend_member', 'ban_member', 'delete_account') THEN
    RETURN admin_private.fail('invalid', 'Choose what to do');
  END IF;
  v_no := admin_private.refuse(CASE WHEN p_decision = 'ask_owner' THEN 'ask_owner' ELSE 'resolve_report' END);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_report:' || p_type || p_id, 0));
  IF admin_private.done_before(p_decision) THEN RETURN jsonb_build_object('ok', true); END IF;
  PERFORM 1 FROM public.content_reports WHERE target_type = p_type AND target_id = p_id AND status IN ('open', 'reviewing', 'escalated') FOR UPDATE;
  SELECT count(*), bool_or(status = 'escalated'), max(target_user_id::text)::uuid INTO v_count, v_escalated, v_user
  FROM public.content_reports WHERE target_type = p_type AND target_id = p_id AND status IN ('open', 'reviewing', 'escalated');
  IF v_count = 0 THEN RETURN admin_private.fail('invalid', 'This was already decided'); END IF;
  IF admin_private.caller_role() <> 'owner' THEN
    IF v_escalated THEN RETURN admin_private.fail('not_allowed', 'This is waiting for an owner'); END IF;
    -- Nobody clears a colleague, or themselves.
    IF p_decision <> 'ask_owner' AND admin_private.is_team(v_user) THEN
      PERFORM admin_private.write_log(p_decision, v_user, NULL, '{"why":"team_protected"}', 'refused');
      RETURN admin_private.fail('team_protected', 'This is about someone on the SINC team. Ask an owner to decide.');
    END IF;
  END IF;

  IF v_remove THEN
    IF p_decision IN ('no_violation', 'ask_owner', 'delete_account') THEN RETURN admin_private.fail('invalid', 'These two do not go together'); END IF;
    v_no := admin_private.refuse('remove_content', v_user);
    IF v_no IS NOT NULL THEN RETURN v_no; END IF;
    IF NOT EXISTS (SELECT 1 FROM admin_private.content_of(p_type, p_id)) THEN
      RETURN admin_private.fail('invalid', 'This was already deleted. Choose something else.');
    END IF;
  END IF;
  IF p_decision IN ('warn_member', 'suspend_member', 'ban_member', 'delete_account') THEN
    v_no := admin_private.measure_problem(v_user, p_decision, p_days);
    IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  END IF;

  -- Everything below is allowed. From here on nothing returns early.
  v_details := jsonb_build_object('content_type', p_type, 'content_id', p_id, 'reports', v_count);
  UPDATE public.content_reports SET
    status = CASE p_decision WHEN 'no_violation' THEN 'dismissed' WHEN 'ask_owner' THEN 'escalated' ELSE 'actioned' END,
    reviewed_at = CASE WHEN p_decision <> 'ask_owner' THEN now() END
  WHERE target_type = p_type AND target_id = p_id AND status IN ('open', 'reviewing', 'escalated');
  IF v_remove THEN
    v_operations := v_operations || admin_private.remove_item(p_type, p_id, v_reason, v_details, p_decision <> 'warn_member');
  END IF;
  IF p_decision IN ('warn_member', 'suspend_member', 'ban_member', 'delete_account') THEN
    v_operations := v_operations || admin_private.take_measure(v_user, p_decision, v_reason, p_days, v_details);
  ELSIF p_decision IN ('no_violation', 'ask_owner') THEN
    PERFORM admin_private.write_log(p_decision, v_user, v_reason, v_details);
  END IF;
  RETURN jsonb_build_object('ok', true, 'operations', to_jsonb(v_operations));
END;
$$;

/* The same measures, taken from a member's page. */
CREATE FUNCTION public.admin_act_on_member(p_user_id uuid, p_measure text, p_reason text, p_days integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_reason text := admin_private.clean_reason(p_reason);
BEGIN
  IF admin_private.caller_role() IS NULL THEN RETURN admin_private.fail('not_found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || p_user_id, 0));
  IF admin_private.done_before(p_measure) THEN RETURN jsonb_build_object('ok', true); END IF;
  v_no := admin_private.measure_problem(p_user_id, p_measure, p_days);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  RETURN jsonb_build_object('ok', true, 'operations', to_jsonb(admin_private.take_measure(p_user_id, p_measure, v_reason, p_days, '{}')));
END;
$$;

CREATE FUNCTION public.admin_lift_suspension(p_user_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_reason text := admin_private.clean_reason(p_reason);
  s public.member_suspensions;
  v_operations uuid[] := '{}';
BEGIN
  v_no := admin_private.refuse('lift_suspension', p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || p_user_id, 0));
  IF admin_private.done_before('lift_suspension') THEN RETURN jsonb_build_object('ok', true); END IF;
  SELECT * INTO s FROM public.member_suspensions WHERE user_id = p_user_id AND closed_at IS NULL AND (ends_at IS NULL OR ends_at > now()) FOR UPDATE;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This member is not suspended'); END IF;
  IF admin_private.caller_role() <> 'owner' AND (s.created_by_role = 'owner' OR s.ends_at IS NULL) THEN
    PERFORM admin_private.write_log('lift_suspension', p_user_id, v_reason, '{"why":"owner_set"}', 'refused');
    RETURN admin_private.fail('not_allowed', 'An owner suspended this member. Only an owner can lift it.');
  END IF;
  UPDATE public.member_suspensions SET closed_at = now(), closed_by = auth.uid(), close_reason = v_reason WHERE id = s.id;
  PERFORM admin_private.write_log('lift_suspension', p_user_id, v_reason, jsonb_build_object('ends_at', s.ends_at));
  IF s.ends_at IS NULL THEN
    v_operations := ARRAY[admin_private.add_operation('unblock_login', 'lift_suspension', p_user_id, v_reason)];
  END IF;
  RETURN jsonb_build_object('ok', true, 'operations', to_jsonb(v_operations));
END;
$$;

/* Support hands a member to the moderators; a moderator hands one to the owners. Marked as the team's own report. */
CREATE FUNCTION public.admin_raise_report(p_user_id uuid, p_reason text, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_support boolean := admin_private.caller_role() = 'support';
  v_action text := CASE WHEN v_support THEN 'pass_to_moderator' ELSE 'ask_owner' END;
  v_no jsonb;
  v_note text := admin_private.clean_reason(p_note);
BEGIN
  v_no := admin_private.refuse(v_action, p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_note IS NULL THEN RETURN admin_private.fail('reason_needed', 'Write a note of 5 to 1000 characters'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN RETURN admin_private.fail('invalid', 'This account no longer exists'); END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('spam', 'harassment', 'hate', 'violence', 'sexual', 'self_harm', 'misinformation', 'impersonation', 'intellectual_property', 'other') THEN
    RETURN admin_private.fail('invalid', 'Choose what it is about');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || p_user_id, 0));
  IF admin_private.done_before(v_action) THEN RETURN jsonb_build_object('ok', true); END IF;
  INSERT INTO public.content_reports (reporter_id, origin, raised_by, target_type, target_id, target_user_id, reason, details, status)
  VALUES (NULL, CASE WHEN v_support THEN 'support' ELSE 'moderator' END, auth.uid(), 'profile', p_user_id, p_user_id, p_reason, v_note, CASE WHEN v_support THEN 'open' ELSE 'escalated' END);
  PERFORM admin_private.write_log(v_action, p_user_id, v_note, jsonb_build_object('content_type', 'profile', 'content_id', p_user_id));
  RETURN jsonb_build_object('ok', true);
END;
$$;

/* What the caller passed on, and whether it was decided. No content and no decision details. */
CREATE FUNCTION public.admin_passed_reports()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM admin_private.require('view_passed_reports');
  RETURN (
    SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM (
      SELECT r.id, r.created_at, r.reason, r.details AS note, r.reviewed_at, admin_private.person(r.target_user_id) AS person,
        CASE WHEN r.status IN ('open', 'reviewing') THEN 'waiting' WHEN r.status = 'escalated' THEN 'owner' ELSE 'completed' END AS state
      FROM public.content_reports r WHERE r.raised_by = auth.uid() ORDER BY r.created_at DESC LIMIT 100
    ) x
  );
END;
$$;

-- 6. Blocked words -----------------------------------------------------------------------------------

CREATE FUNCTION public.admin_words(p_search text DEFAULT NULL, p_category text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM admin_private.require('manage_words');
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.moderation_blocked_terms),
    'items', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('term', x.term, 'category', x.category) ORDER BY x.term), '[]'::jsonb) FROM (
        SELECT t.term, t.category FROM public.moderation_blocked_terms t
        WHERE (p_category IS NULL OR t.category = p_category) AND (p_search IS NULL OR strpos(t.term, lower(btrim(p_search))) > 0)
        ORDER BY t.term LIMIT 500
      ) x));
END;
$$;

CREATE FUNCTION public.admin_add_word(p_term text, p_category text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb := admin_private.refuse('manage_words');
  v_term text := lower(regexp_replace(btrim(p_term), '\s+', ' ', 'g'));
BEGIN
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF admin_private.too_many('words', 200, 3600) THEN RETURN admin_private.fail('slow_down'); END IF;
  IF v_term IS NULL OR char_length(v_term) NOT BETWEEN 2 AND 80 THEN RETURN admin_private.fail('invalid', 'Write a word or phrase of 2 to 80 characters'); END IF;
  -- Without a letter or number it would match ordinary punctuation.
  IF v_term !~ '[[:alnum:]]' THEN RETURN admin_private.fail('invalid', 'Use at least one letter or number'); END IF;
  IF p_category IS NULL OR p_category NOT IN ('spam', 'scam', 'sexual', 'hate', 'violence', 'other') THEN RETURN admin_private.fail('invalid', 'Choose a category'); END IF;
  INSERT INTO public.moderation_blocked_terms (term, category) VALUES (v_term, p_category) ON CONFLICT (term) DO NOTHING;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This is already on the list'); END IF;
  PERFORM admin_private.write_log('add_word', NULL, NULL, jsonb_build_object('term', v_term, 'category', p_category));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE FUNCTION public.admin_remove_word(p_term text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb := admin_private.refuse('manage_words');
  v_category text;
BEGIN
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  DELETE FROM public.moderation_blocked_terms WHERE term = p_term RETURNING category INTO v_category;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This is no longer on the list'); END IF;
  PERFORM admin_private.write_log('remove_word', NULL, NULL, jsonb_build_object('term', p_term, 'category', v_category));
  RETURN jsonb_build_object('ok', true);
END;
$$;

/* Server only, as before. Blocking and unblocking a login follow the suspensions table at the moment they run,
   so running an old one again cannot undo a newer decision. */
CREATE OR REPLACE FUNCTION public.admin_operation_work(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('kind', o.kind, 'target_id', o.target_id, 'details', o.details,
    'banned', EXISTS (SELECT 1 FROM public.member_suspensions s WHERE s.user_id = o.target_id AND s.closed_at IS NULL AND s.ends_at IS NULL))
  FROM public.admin_operations o WHERE o.id = p_id AND o.status = 'running';
$$;

-- 7. Who may call what -------------------------------------------------------------------------------

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA admin_private FROM PUBLIC, anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION
  public.not_suspended(), public.my_suspension(), public.purge_removed_content(), public.admin_reports(text, timestamptz, uuid), public.admin_report(text, uuid),
  public.admin_open_file(text, uuid, integer), public.admin_file_place(text, uuid, integer),
  public.admin_decide_report(text, uuid, text, text, boolean, integer), public.admin_act_on_member(uuid, text, text, integer),
  public.admin_lift_suspension(uuid, text), public.admin_raise_report(uuid, text, text), public.admin_passed_reports(),
  public.admin_words(text, text), public.admin_add_word(text, text), public.admin_remove_word(text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.not_suspended(), public.my_suspension(), public.admin_reports(text, timestamptz, uuid), public.admin_report(text, uuid),
  public.admin_open_file(text, uuid, integer), public.admin_decide_report(text, uuid, text, text, boolean, integer),
  public.admin_act_on_member(uuid, text, text, integer), public.admin_lift_suspension(uuid, text), public.admin_raise_report(uuid, text, text),
  public.admin_passed_reports(), public.admin_words(text, text), public.admin_add_word(text, text), public.admin_remove_word(text)
TO authenticated;

GRANT EXECUTE ON FUNCTION public.admin_file_place(text, uuid, integer), public.purge_removed_content() TO service_role;
