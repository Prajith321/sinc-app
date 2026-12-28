-- Privacy and data-integrity fixes from the December 2026 security review.
-- Changes rules, functions and triggers. No table or row is removed.

-- Checks used inside other functions. They answer for any two members, so members cannot call them.
CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon, authenticated;

-- ── Who may ask what ────────────────────────────────────────────────────────

CREATE FUNCTION app_private.blocked(_a uuid, _b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.blocked_users
    WHERE (blocker_user_id = _a AND blocked_user_id = _b)
       OR (blocker_user_id = _b AND blocked_user_id = _a)
  );
$$;

CREATE FUNCTION app_private.is_member(_conversation_id uuid, _user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.conversation_members WHERE conversation_id = _conversation_id AND user_id = _user_id);
$$;

CREATE FUNCTION app_private.follows(_follower uuid, _followed uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.follow_requests
    WHERE follower_user_id = _follower AND following_user_id = _followed AND status = 'accepted'
  );
$$;

/* A private profile is for accepted followers, or for verified members if its owner chose that. */
CREATE FUNCTION app_private.sees_private_profile(_viewer uuid, _owner uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN (SELECT d.privacy_settings ->> 'profile_visibility' FROM public.user_private_details d WHERE d.user_id = _owner) = 'verified_profile'
      THEN coalesce((SELECT p.is_verified FROM public.profiles p WHERE p.id = _viewer), false)
    ELSE app_private.follows(_viewer, _owner)
  END;
$$;

/* True for the server itself, and for a member asking about themselves. */
CREATE FUNCTION app_private.may_ask_about(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(_user_id = auth.uid(), false) OR coalesce(auth.role(), '') NOT IN ('anon', 'authenticated');
$$;

-- The access rules call these with the member's own id. They now refuse to answer about anyone else.
CREATE OR REPLACE FUNCTION public.is_blocked(_user_a uuid, _user_b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- NULL, not false: "NOT is_blocked(...)" then refuses instead of allowing.
  SELECT CASE WHEN app_private.may_ask_about(_user_a) OR app_private.may_ask_about(_user_b) THEN app_private.blocked(_user_a, _user_b) END;
$$;

CREATE OR REPLACE FUNCTION public.is_member_of(_conversation_id uuid, _user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.may_ask_about(_user_id) AND app_private.is_member(_conversation_id, _user_id);
$$;

CREATE OR REPLACE FUNCTION public.can_view_user_content(_viewer_id uuid, _author_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.may_ask_about(_viewer_id) AND EXISTS (
    SELECT 1 FROM public.profiles pr
    WHERE pr.id = _author_id
      AND (_viewer_id = _author_id
        OR (NOT app_private.blocked(_viewer_id, _author_id)
          AND (NOT pr.is_private OR app_private.sees_private_profile(_viewer_id, _author_id))))
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_post(_viewer_id uuid, _post_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.may_ask_about(_viewer_id) AND EXISTS (
    SELECT 1 FROM public.posts p
    JOIN public.profiles pr ON pr.id = p.user_id
    WHERE p.id = _post_id
      AND (p.user_id = _viewer_id
        OR (NOT app_private.blocked(_viewer_id, p.user_id)
          AND (NOT pr.is_private OR app_private.sees_private_profile(_viewer_id, p.user_id))
          AND (NOT p.is_private OR app_private.follows(_viewer_id, p.user_id))))
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_blocked(uuid, uuid), public.is_member_of(uuid, uuid),
  public.can_view_user_content(uuid, uuid), public.can_view_post(uuid, uuid) FROM PUBLIC, anon;

-- ── Rules that were written twice ───────────────────────────────────────────
-- Each of these repeats another rule on the same table. The ones on conversations and messages also had their
-- arguments the wrong way round, so they never matched anything.
DROP POLICY conversations_select_members ON public.conversations;
DROP POLICY conversation_members_select_members ON public.conversation_members;
DROP POLICY messages_select_members ON public.messages;
DROP POLICY messages_insert_sender ON public.messages;
DROP POLICY message_status_select_members ON public.message_status;
DROP POLICY message_status_all_own ON public.message_status;
DROP POLICY domain_messages_insert_own ON public.domain_messages;
DROP POLICY follow_requests_delete_involved ON public.follow_requests;
DROP POLICY follow_requests_select_involved ON public.follow_requests;
DROP POLICY post_shares_select_involved ON public.post_shares;
DROP POLICY updates_select_visibility ON public.updates;
DROP POLICY update_views_select_authorized ON public.update_views;
DROP POLICY profile_projects_all_own ON public.profile_projects;
DROP POLICY profile_certifications_all_own ON public.profile_certifications;
DROP POLICY user_domains_all_own ON public.user_domains;
DROP POLICY user_private_details_all_own ON public.user_private_details;

-- What is left reads the member's id once for each query instead of once for each row.
ALTER POLICY conversations_select_member ON public.conversations USING (public.is_member_of(id, (SELECT auth.uid())));
ALTER POLICY conversation_members_select_member ON public.conversation_members
  USING (user_id = (SELECT auth.uid()) OR public.is_member_of(conversation_id, (SELECT auth.uid())));
ALTER POLICY messages_select_member ON public.messages
  USING (public.is_member_of(conversation_id, (SELECT auth.uid()))
    AND (sender_id = (SELECT auth.uid()) OR NOT public.is_blocked((SELECT auth.uid()), sender_id)));
ALTER POLICY messages_insert_member ON public.messages
  WITH CHECK (sender_id = (SELECT auth.uid()) AND public.is_member_of(conversation_id, (SELECT auth.uid())));
ALTER POLICY message_status_select_own ON public.message_status USING (user_id = (SELECT auth.uid()));
ALTER POLICY updates_update_own ON public.updates USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

-- ── Likes, comments, follows and progress updates ───────────────────────────

-- A like from someone you blocked, or who blocked you, is hidden like their comments are.
ALTER POLICY post_likes_select_visibility ON public.post_likes
  USING (user_id = (SELECT auth.uid())
    OR (public.can_view_post((SELECT auth.uid()), post_id) AND NOT public.is_blocked((SELECT auth.uid()), user_id)));

-- Asking again is not possible while one of the two has blocked the other.
ALTER POLICY follow_requests_update_by_follower ON public.follow_requests
  WITH CHECK ((SELECT auth.uid()) = follower_user_id AND status = 'pending' AND NOT public.is_blocked((SELECT auth.uid()), following_user_id));

/* Refuses a change to the columns named in the trigger. */
CREATE FUNCTION app_private.keep_columns()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_column text;
BEGIN
  FOREACH v_column IN ARRAY TG_ARGV LOOP
    IF to_jsonb(NEW) -> v_column IS DISTINCT FROM to_jsonb(OLD) -> v_column THEN
      RAISE EXCEPTION 'The % of a % row cannot be changed', v_column, TG_TABLE_NAME USING ERRCODE = '42501';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

/* The server's clock, not the member's, says when something happened. */
CREATE FUNCTION app_private.server_time()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.created_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER posts_keep_columns BEFORE UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION app_private.keep_columns('id', 'user_id', 'created_at');
CREATE TRIGGER post_comments_keep_columns BEFORE UPDATE ON public.post_comments
  FOR EACH ROW EXECUTE FUNCTION app_private.keep_columns('id', 'post_id', 'user_id', 'created_at');
CREATE TRIGGER post_likes_keep_columns BEFORE UPDATE ON public.post_likes
  FOR EACH ROW EXECUTE FUNCTION app_private.keep_columns('id', 'post_id', 'user_id', 'created_at');
CREATE TRIGGER follow_requests_keep_columns BEFORE UPDATE ON public.follow_requests
  FOR EACH ROW EXECUTE FUNCTION app_private.keep_columns('id', 'follower_user_id', 'following_user_id', 'created_at');

CREATE TRIGGER posts_server_time BEFORE INSERT ON public.posts FOR EACH ROW EXECUTE FUNCTION app_private.server_time();
CREATE TRIGGER post_comments_server_time BEFORE INSERT ON public.post_comments FOR EACH ROW EXECUTE FUNCTION app_private.server_time();
CREATE TRIGGER post_likes_server_time BEFORE INSERT ON public.post_likes FOR EACH ROW EXECUTE FUNCTION app_private.server_time();
CREATE TRIGGER post_shares_server_time BEFORE INSERT ON public.post_shares FOR EACH ROW EXECUTE FUNCTION app_private.server_time();
CREATE TRIGGER follow_requests_server_time BEFORE INSERT ON public.follow_requests FOR EACH ROW EXECUTE FUNCTION app_private.server_time();
CREATE TRIGGER domain_messages_server_time BEFORE INSERT ON public.domain_messages FOR EACH ROW EXECUTE FUNCTION app_private.server_time();

CREATE OR REPLACE FUNCTION public.set_follow_request_accepted_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.status <> 'accepted' AND NEW.status = 'accepted' THEN
    NEW.accepted_at := now();
  ELSE
    NEW.accepted_at := OLD.accepted_at;
  END IF;
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

/* A progress update belongs to a project, job, course, certificate or achievement of the same member. */
CREATE FUNCTION public.owns_profile_item(_item_type text, _item_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE _item_type
    WHEN 'project' THEN EXISTS (SELECT 1 FROM public.profile_projects i WHERE i.id::text = _item_id AND i.user_id = auth.uid())
    WHEN 'experience' THEN EXISTS (SELECT 1 FROM public.profile_experience i WHERE i.id::text = _item_id AND i.user_id = auth.uid())
    WHEN 'education' THEN EXISTS (SELECT 1 FROM public.profile_education i WHERE i.id::text = _item_id AND i.user_id = auth.uid())
    WHEN 'certification' THEN EXISTS (SELECT 1 FROM public.profile_certifications i WHERE i.id::text = _item_id AND i.user_id = auth.uid())
    WHEN 'achievement' THEN EXISTS (SELECT 1 FROM public.profile_achievements i WHERE i.id::text = _item_id AND i.user_id = auth.uid())
    ELSE false
  END;
$$;
REVOKE EXECUTE ON FUNCTION public.owns_profile_item(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owns_profile_item(text, text) TO authenticated;

DROP POLICY profile_item_updates_all_own ON public.profile_item_updates;
DROP POLICY profile_item_updates_select ON public.profile_item_updates;
CREATE POLICY profile_item_updates_select ON public.profile_item_updates FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.can_view_user_content((SELECT auth.uid()), user_id));
CREATE POLICY profile_item_updates_insert_own ON public.profile_item_updates FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.owns_profile_item(item_type, item_id));
CREATE POLICY profile_item_updates_update_own ON public.profile_item_updates FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()) AND public.owns_profile_item(item_type, item_id));
CREATE POLICY profile_item_updates_delete_own ON public.profile_item_updates FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

/* The totals of an account. They no longer move when the viewer blocks someone, which showed who follows a private account. */
CREATE OR REPLACE FUNCTION public.get_follow_counts(p_user_id uuid)
RETURNS TABLE(followers bigint, following bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT
    (SELECT count(*) FROM public.follow_requests f WHERE f.following_user_id = p_user_id AND f.status = 'accepted'),
    (SELECT count(*) FROM public.follow_requests f WHERE f.follower_user_id = p_user_id AND f.status = 'accepted')
  WHERE auth.uid() IS NOT NULL AND NOT app_private.blocked(auth.uid(), p_user_id);
$$;

/* Members agree to the Community Guidelines before their first post, as they already do for stories. */
CREATE FUNCTION app_private.posts_need_terms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_accepted_community_terms(auth.uid()) THEN
    RAISE EXCEPTION 'Accept the Terms and Community Guidelines before posting' USING ERRCODE = '42501', HINT = 'community_terms';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER posts_need_terms BEFORE INSERT ON public.posts FOR EACH ROW EXECUTE FUNCTION app_private.posts_need_terms();

CREATE OR REPLACE FUNCTION public.has_accepted_community_terms(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.may_ask_about(p_user_id)
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id AND p.community_terms_accepted_at IS NOT NULL);
$$;

-- ── Location ────────────────────────────────────────────────────────────────

/* What others see: town, region or country. Never the street or area, which the full text can contain. */
CREATE FUNCTION app_private.location_summary(p_city text, p_state text, p_country text, p_text text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN nullif(btrim(p_city), '') IS NOT NULL OR nullif(btrim(p_state), '') IS NOT NULL
      THEN concat_ws(', ', nullif(btrim(p_city), ''), nullif(nullif(btrim(p_state), ''), btrim(coalesce(p_city, ''))))
    ELSE coalesce(nullif(btrim(p_country), ''), p_text)
  END;
$$;

CREATE OR REPLACE FUNCTION public.user_private_details_sync_location()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Written by profiles_apply_location_visibility, which sets the public copy itself
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    UPDATE public.profiles
    SET location = NULL, location_city = NULL, location_state = NULL, location_country = NULL
    WHERE id = OLD.user_id;
    RETURN NULL;
  END IF;

  -- is_private is read from the row being updated. A second copy of the table would show the value from before
  -- another save that is still finishing, and publish a location that has just been made private.
  UPDATE public.profiles p
  SET location = CASE WHEN public.effective_location_visibility(NEW.privacy_settings, p.is_private) = 'everyone'
        THEN app_private.location_summary(NEW.location_city, NEW.location_state, NEW.location_country, NEW.location) END,
      location_city = CASE WHEN public.effective_location_visibility(NEW.privacy_settings, p.is_private) = 'everyone' THEN NEW.location_city END,
      location_state = CASE WHEN public.effective_location_visibility(NEW.privacy_settings, p.is_private) = 'everyone' THEN NEW.location_state END,
      location_country = CASE WHEN public.effective_location_visibility(NEW.privacy_settings, p.is_private) = 'everyone' THEN NEW.location_country END
  WHERE p.id = NEW.user_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.profiles_apply_location_visibility()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d public.user_private_details%ROWTYPE;
BEGIN
  -- Written by user_private_details_sync_location, which has already applied the choice
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND (NEW.location, NEW.location_city, NEW.location_state, NEW.location_country)
         IS DISTINCT FROM (OLD.location, OLD.location_city, OLD.location_state, OLD.location_country)
     -- An older app that can't see a hidden location sends blanks: that is not a request to erase it
     AND coalesce(nullif(btrim(NEW.location), ''), nullif(btrim(NEW.location_city), ''),
                  nullif(btrim(NEW.location_state), ''), nullif(btrim(NEW.location_country), '')) IS NOT NULL
  THEN
    INSERT INTO public.user_private_details AS upd (user_id, location, location_city, location_state, location_country)
    VALUES (NEW.id, NEW.location, NEW.location_city, NEW.location_state, NEW.location_country)
    ON CONFLICT (user_id) DO UPDATE SET
      location = excluded.location,
      location_city = excluded.location_city,
      location_state = excluded.location_state,
      location_country = excluded.location_country,
      updated_at = now();
  END IF;

  SELECT * INTO d FROM public.user_private_details WHERE user_id = NEW.id;

  IF public.effective_location_visibility(d.privacy_settings, NEW.is_private) = 'everyone' THEN
    NEW.location := app_private.location_summary(d.location_city, d.location_state, d.location_country, d.location);
    NEW.location_city := d.location_city;
    NEW.location_state := d.location_state;
    NEW.location_country := d.location_country;
  ELSE
    NEW.location := NULL;
    NEW.location_city := NULL;
    NEW.location_state := NULL;
    NEW.location_country := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_profile_location(p_user_id uuid)
RETURNS TABLE(location text, location_city text, location_state text, location_country text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN d.user_id = auth.uid() THEN d.location
              ELSE app_private.location_summary(d.location_city, d.location_state, d.location_country, d.location) END,
    d.location_city, d.location_state, d.location_country
  FROM public.user_private_details d
  JOIN public.profiles p ON p.id = d.user_id
  CROSS JOIN LATERAL (SELECT public.effective_location_visibility(d.privacy_settings, p.is_private) AS who) v
  WHERE d.user_id = p_user_id
    AND auth.uid() IS NOT NULL
    AND (d.user_id = auth.uid()
      OR (NOT app_private.blocked(auth.uid(), d.user_id)
        AND (v.who = 'everyone' OR (v.who = 'followers' AND app_private.follows(auth.uid(), d.user_id)))));
$$;

-- Writes the public summary again from what each member saved. The trigger above does the work; the saved text stays as it is.
UPDATE public.profiles SET is_private = is_private WHERE location IS NOT NULL;

-- ── Pictures and videos of posts ────────────────────────────────────────────

/* posts/<author>/<post>/<file>: readable by whoever can see that post now. */
CREATE FUNCTION public.can_view_post_media(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.id::text = split_part(p_name, '/', 3)
      AND p.user_id::text = split_part(p_name, '/', 2)
      AND public.can_view_post(auth.uid(), p.id)
  );
$$;
REVOKE EXECUTE ON FUNCTION public.can_view_post_media(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_post_media(text) TO authenticated;

UPDATE storage.buckets SET public = false WHERE id = 'post-media';
ALTER POLICY post_media_select_visibility ON storage.objects
  USING (bucket_id = 'post-media'
    AND ((SELECT auth.uid())::text = (storage.foldername(name))[2] OR public.can_view_post_media(name)));

-- ── Reports ─────────────────────────────────────────────────────────────────

/* A member can report what they can read. A profile can always be reported: whoever harasses someone and then
   blocks them must not escape a report, and the id reveals nothing. */
CREATE OR REPLACE FUNCTION public.content_reports_before_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
    v_visible := public.can_view_post(v_me, NEW.target_id);
  ELSIF NEW.target_type = 'comment' THEN
    SELECT c.user_id, public.can_view_post(v_me, c.post_id) AND NOT app_private.blocked(v_me, c.user_id) INTO v_owner, v_visible
    FROM public.post_comments c WHERE c.id = NEW.target_id;
  ELSIF NEW.target_type = 'profile' THEN
    SELECT pr.id INTO v_owner FROM public.profiles pr WHERE pr.id = NEW.target_id;
    v_visible := true;
  ELSIF NEW.target_type = 'message' THEN
    SELECT m.sender_id, app_private.is_member(m.conversation_id, v_me) AND NOT app_private.blocked(v_me, m.sender_id) INTO v_owner, v_visible
    FROM public.messages m WHERE m.id = NEW.target_id;
  ELSIF NEW.target_type = 'domain_message' THEN
    SELECT d.user_id, NOT app_private.blocked(v_me, d.user_id) INTO v_owner, v_visible
    FROM public.domain_messages d WHERE d.id = NEW.target_id;
  ELSIF NEW.target_type = 'update' THEN
    SELECT u.user_id, u.expires_at > now() AND public.can_view_user_content(v_me, u.user_id) INTO v_owner, v_visible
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

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private FROM PUBLIC, anon, authenticated;
