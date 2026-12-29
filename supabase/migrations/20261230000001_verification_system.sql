-- Verified badge: one life cycle for every request, a verification team, and a history that is only added to.
--
-- Members never write to verification_requests themselves any more. They call request_verification(),
-- answer_verification() and set_verification_preference(); the team calls the admin_verification_* functions.
-- profiles.is_verified follows the request: it is true exactly while the newest decision is "approved".

-- ---------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------
ALTER TABLE public.verification_requests DROP CONSTRAINT verification_requests_status_check;
UPDATE public.verification_requests SET status = 'declined' WHERE status = 'rejected';
ALTER TABLE public.verification_requests
  ADD CONSTRAINT verification_requests_status_check CHECK (status IN ('pending', 'in_review', 'needs_info', 'approved', 'declined', 'revoked')),
  -- manual: the member asked. automatic: sent when the profile was complete. team: given without a request.
  ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'automatic', 'team')),
  -- When the member agreed that the team looks at a profile that may be private.
  ADD COLUMN consent_at timestamptz,
  ADD COLUMN assigned_to uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN decided_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN decided_at timestamptz,
  -- What the member is told: the question, or why it was declined or removed. Never an internal note.
  ADD COLUMN member_message text CHECK (char_length(member_message) <= 1000),
  ADD COLUMN info_text text CHECK (char_length(info_text) <= 2000),
  ADD COLUMN info_sent_at timestamptz;
UPDATE public.verification_requests SET decided_at = updated_at WHERE status IN ('approved', 'declined');

DROP INDEX public.verification_requests_one_pending;
CREATE UNIQUE INDEX verification_requests_one_open ON public.verification_requests (user_id) WHERE status IN ('pending', 'in_review', 'needs_info');
DROP INDEX public.idx_verification_requests_status;
CREATE INDEX verification_requests_status_idx ON public.verification_requests (status, created_at);
CREATE INDEX verification_requests_assigned_idx ON public.verification_requests (assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX verification_requests_decided_by_idx ON public.verification_requests (decided_by) WHERE decided_by IS NOT NULL;
CREATE INDEX verification_requests_decided_idx ON public.verification_requests (decided_at DESC) WHERE decided_at IS NOT NULL;

-- Everything that ever happened to a request, internal notes included. Only added to.
CREATE TABLE public.verification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.verification_requests (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  event text NOT NULL CHECK (event IN ('submitted', 'assigned', 'released', 'started', 'info_requested', 'info_sent', 'approved', 'declined', 'revoked', 'note')),
  actor_kind text NOT NULL CHECK (actor_kind IN ('member', 'team', 'system')),
  -- No foreign keys: who did it stays readable after an account is gone, as in admin_log.
  actor_id uuid,
  actor_username text,
  from_status text,
  to_status text,
  message text CHECK (char_length(message) <= 2000),
  internal_note text CHECK (char_length(internal_note) <= 2000),
  assigned_to uuid,
  assigned_username text
);
CREATE INDEX verification_events_request_idx ON public.verification_events (request_id, created_at);
CREATE INDEX verification_events_time_idx ON public.verification_events (event, created_at DESC);
CREATE INDEX verification_events_actor_idx ON public.verification_events (actor_id, created_at DESC) WHERE actor_kind = 'team';
ALTER TABLE public.verification_events ENABLE ROW LEVEL SECURITY; -- and no policy: read through the functions below

-- Whether a member wants the request sent for them. No row: they did not choose.
CREATE TABLE public.verification_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  automatic boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.verification_preferences ENABLE ROW LEVEL SECURITY;

-- manual: only when a member asks. both: each member chooses, and nobody is sent without choosing it.
-- automatic: every public profile when it is complete, except of members who switched it off.
CREATE TABLE admin_private.verification_settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  mode text NOT NULL DEFAULT 'both' CHECK (mode IN ('manual', 'automatic', 'both')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL
);
INSERT INTO admin_private.verification_settings DEFAULT VALUES;
CREATE INDEX verification_settings_by_idx ON admin_private.verification_settings (updated_by);
ALTER TABLE admin_private.verification_settings ENABLE ROW LEVEL SECURITY;

-- Until when someone on the team has seen what is new.
CREATE TABLE admin_private.verification_seen (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  seen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE admin_private.verification_seen ENABLE ROW LEVEL SECURITY;

DROP POLICY verification_requests_owner_insert ON public.verification_requests;
REVOKE ALL ON public.verification_requests, public.verification_events, public.verification_preferences FROM PUBLIC, anon, authenticated;
REVOKE ALL ON admin_private.verification_settings, admin_private.verification_seen FROM PUBLIC, anon, authenticated, service_role;
-- Their own request, without who on the team looks at it.
GRANT SELECT (id, user_id, status, created_at, updated_at) ON public.verification_requests TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. The verification team
-- ---------------------------------------------------------------------------------------------
ALTER TABLE public.team_members DROP CONSTRAINT team_members_role_check;
ALTER TABLE public.team_members ADD CONSTRAINT team_members_role_check CHECK (role IN ('owner', 'moderator', 'support', 'verification_team'));

UPDATE admin_private.permissions SET roles = '{owner,moderator,verification_team}' WHERE action = 'decide_verification';
UPDATE admin_private.permissions SET roles = '{owner,moderator,support,verification_team}' WHERE action = 'view_log'; -- only their own entries
INSERT INTO admin_private.permissions (action, roles, recent_code, protects_team) VALUES
  ('view_verification', '{owner,moderator,verification_team}', false, false),
  ('revoke_verification', '{owner,moderator}', false, false),
  ('give_badge', '{owner,moderator}', false, false),              -- without a request
  ('override_verification', '{owner}', false, false),             -- approve what was declined, or an incomplete profile
  ('assign_verification', '{owner}', false, false),               -- to someone else, or away from someone else
  ('view_verification_team', '{owner}', false, false),
  ('change_verification_mode', '{owner}', true, false);

-- ---------------------------------------------------------------------------------------------
-- 3. Profile completion. The same five required steps as profileCompletion() in packages/shared.
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION app_private.profile_steps(p_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'basics', coalesce(p.name ~ '\S' AND p.role ~ '\S' AND p.role <> 'Member', false),
    'profession', coalesce(p.profession_type ~ '\S', false),
    -- The private copy: a hidden location counts as filled in.
    'location', coalesce(d.location_city ~ '\S' AND d.location_country ~ '\S', false),
    'skills', coalesce(cardinality(p.skills), 0) >= 3,
    'domains', coalesce(cardinality(p.domains), 0) >= 1)
  FROM public.profiles p LEFT JOIN public.user_private_details d ON d.user_id = p.id
  WHERE p.id = p_user_id;
$$;

CREATE FUNCTION app_private.steps_percent(p_steps jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT round(100.0 * count(*) FILTER (WHERE value = 'true') / nullif(count(*), 0))::integer FROM jsonb_each(p_steps);
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. The life cycle, enforced for every writer
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION admin_private.check_verification_move() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT (NEW.status = 'pending' OR (NEW.status = 'approved' AND NEW.source = 'team')) THEN
      RAISE EXCEPTION 'A verification request starts as pending' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> OLD.status AND NOT (CASE OLD.status
      WHEN 'pending' THEN NEW.status IN ('in_review', 'needs_info', 'approved', 'declined')
      WHEN 'in_review' THEN NEW.status IN ('pending', 'needs_info', 'approved', 'declined')
      WHEN 'needs_info' THEN NEW.status IN ('pending', 'in_review', 'approved', 'declined')
      WHEN 'declined' THEN NEW.status = 'approved'
      WHEN 'approved' THEN NEW.status = 'revoked'
      ELSE false END) THEN
    RAISE EXCEPTION 'A verification request cannot go from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  IF (NEW.id, NEW.user_id, NEW.source, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.user_id, OLD.source, OLD.created_at) THEN
    RAISE EXCEPTION 'Whose request this is cannot change' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER verification_requests_check_move BEFORE INSERT OR UPDATE ON public.verification_requests
  FOR EACH ROW EXECUTE FUNCTION admin_private.check_verification_move();

-- The badge has one source: the status of the request.
CREATE FUNCTION admin_private.verification_sets_badge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('approved', 'revoked') AND (TG_OP = 'INSERT' OR NEW.status <> OLD.status) THEN
    UPDATE public.profiles SET is_verified = NEW.status = 'approved', verification_status = CASE NEW.status WHEN 'approved' THEN 'verified' ELSE 'none' END
    WHERE id = NEW.user_id;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER verification_requests_set_badge AFTER INSERT OR UPDATE OF status ON public.verification_requests
  FOR EACH ROW EXECUTE FUNCTION admin_private.verification_sets_badge();

-- History goes only together with the account it belongs to.
CREATE FUNCTION admin_private.verification_history_stays() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'The verification history cannot be changed' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER verification_events_no_change BEFORE UPDATE OR DELETE ON public.verification_events
  FOR EACH ROW EXECUTE FUNCTION admin_private.verification_history_stays();
CREATE TRIGGER verification_events_no_truncate BEFORE TRUNCATE ON public.verification_events
  FOR EACH STATEMENT EXECUTE FUNCTION admin_private.log_is_add_only();

CREATE FUNCTION admin_private.verification_event(p_request uuid, p_event text, p_kind text, p_actor uuid, p_from text, p_to text,
  p_message text DEFAULT NULL, p_note text DEFAULT NULL, p_assigned uuid DEFAULT NULL) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.verification_events (request_id, event, actor_kind, actor_id, actor_username, from_status, to_status, message, internal_note, assigned_to, assigned_username)
  VALUES (p_request, p_event, p_kind, p_actor, admin_private.username_of(p_actor), p_from, p_to, p_message, p_note, p_assigned, admin_private.username_of(p_assigned));
$$;

CREATE FUNCTION admin_private.tell_member(p_user_id uuid, p_message text) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.member_notices (user_id, kind, message, created_by) VALUES (p_user_id, 'team', p_message, auth.uid());
$$;

-- Requests that exist already get their history; a badge without a request gets one.
INSERT INTO public.verification_requests (user_id, status, source, decided_at)
  SELECT p.id, 'approved', 'team', now() FROM public.profiles p
  WHERE p.is_verified AND NOT EXISTS (SELECT 1 FROM public.verification_requests r WHERE r.user_id = p.id AND r.status = 'approved');
INSERT INTO public.verification_events (request_id, created_at, event, actor_kind, actor_id, actor_username, to_status)
  SELECT r.id, r.created_at, 'submitted', 'member', r.user_id, p.username, 'pending'
  FROM public.verification_requests r JOIN public.profiles p ON p.id = r.user_id WHERE r.source <> 'team';
INSERT INTO public.verification_events (request_id, created_at, event, actor_kind, from_status, to_status)
  SELECT r.id, r.decided_at, r.status, 'system', CASE WHEN r.source <> 'team' THEN 'pending' END, r.status
  FROM public.verification_requests r WHERE r.status IN ('approved', 'declined');

-- ---------------------------------------------------------------------------------------------
-- 5. Members
-- ---------------------------------------------------------------------------------------------
-- Sends the request of a member whose profile is complete, if that is switched on. At most once for each account:
-- after any earlier request, asking again is up to the member.
CREATE FUNCTION app_private.submit_if_complete(p_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_mode text;
  v_pref public.verification_preferences;
  v_id uuid;
BEGIN
  SELECT mode INTO v_mode FROM admin_private.verification_settings;
  IF v_mode = 'manual' OR EXISTS (SELECT 1 FROM public.verification_requests WHERE user_id = p_user_id) THEN RETURN; END IF;
  SELECT * INTO v_pref FROM public.verification_preferences WHERE user_id = p_user_id;
  IF NOT coalesce(v_pref.automatic,
      -- Without a choice of their own, only what everyone can see anyway is sent.
      v_mode = 'automatic' AND EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND NOT is_private)) THEN
    RETURN;
  END IF;
  IF coalesce(app_private.steps_percent(app_private.profile_steps(p_user_id)), 0) < 100 OR public.is_suspended(p_user_id) THEN RETURN; END IF;
  INSERT INTO public.verification_requests (user_id, source, consent_at)
  VALUES (p_user_id, 'automatic', CASE WHEN v_pref.automatic THEN v_pref.updated_at END)
  ON CONFLICT DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN; END IF;
  PERFORM admin_private.verification_event(v_id, 'submitted', 'system', p_user_id, NULL, 'pending');
  PERFORM admin_private.tell_member(p_user_id, 'Your profile is complete, so it was sent to the SINC team for the verified badge. You will be told what they decide. You can follow it on your profile.');
END;
$$;

CREATE FUNCTION app_private.profile_saved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app_private.submit_if_complete(CASE TG_TABLE_NAME WHEN 'profiles' THEN (to_jsonb(NEW) ->> 'id')::uuid ELSE (to_jsonb(NEW) ->> 'user_id')::uuid END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER profiles_submit_when_complete AFTER UPDATE OF name, role, profession_type, skills, domains, location_city, location_country, is_private ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION app_private.profile_saved();
CREATE TRIGGER user_private_details_submit_when_complete AFTER INSERT OR UPDATE OF location_city, location_country ON public.user_private_details
  FOR EACH ROW EXECUTE FUNCTION app_private.profile_saved();

-- What the signed-in member may know about their own verification. Never who on the team decided, never a note.
CREATE FUNCTION public.my_verification() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me uuid := auth.uid();
  v_verified boolean;
  v_steps jsonb;
  v_mode text;
  r public.verification_requests;
  v_open boolean;
  v_from timestamptz;
BEGIN
  SELECT is_verified INTO v_verified FROM public.profiles WHERE id = v_me;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  v_steps := app_private.profile_steps(v_me);
  SELECT mode INTO v_mode FROM admin_private.verification_settings;
  SELECT * INTO r FROM public.verification_requests WHERE user_id = v_me ORDER BY created_at DESC, id DESC LIMIT 1;
  v_open := coalesce(r.status IN ('pending', 'in_review', 'needs_info'), false);
  v_from := CASE WHEN r.status IN ('declined', 'revoked') THEN r.decided_at + interval '7 days' END;
  RETURN jsonb_build_object(
    'status', CASE WHEN v_verified THEN 'approved' WHEN v_open OR r.status IN ('declined', 'revoked') THEN r.status
      WHEN app_private.steps_percent(v_steps) = 100 THEN 'eligible' ELSE 'not_eligible' END,
    'verified', v_verified,
    'completion', app_private.steps_percent(v_steps),
    'steps', v_steps,
    'can_ask', NOT v_verified AND NOT v_open AND app_private.steps_percent(v_steps) = 100 AND coalesce(v_from <= now(), true),
    'can_ask_from', v_from,
    'mode', v_mode,
    -- The member's own choice, or what happens without one.
    'automatic', coalesce((SELECT p.automatic FROM public.verification_preferences p WHERE p.user_id = v_me),
      v_mode = 'automatic' AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_me AND NOT is_private)),
    'request', CASE WHEN r.id IS NOT NULL AND r.source <> 'team' THEN jsonb_build_object('submitted_at', r.created_at, 'source', r.source,
      'updated_at', r.updated_at, 'info_text', r.info_text, 'info_sent_at', r.info_sent_at) END,
    'decided_at', r.decided_at,
    'message', CASE WHEN r.status IN ('needs_info', 'declined', 'revoked') THEN r.member_message END);
END;
$$;

CREATE FUNCTION public.request_verification(p_consent boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me uuid := auth.uid();
  v jsonb;
  v_id uuid;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  PERFORM admin_private.suspension_error(v_me);
  IF p_consent IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirm that the SINC team may review your profile' USING ERRCODE = 'P0001', HINT = 'consent';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || v_me, 0));
  v := public.my_verification();
  -- Pressing the button twice is one request.
  IF v ->> 'status' IN ('pending', 'in_review', 'needs_info', 'approved') THEN RETURN v; END IF;
  IF (v ->> 'completion')::integer < 100 THEN
    RAISE EXCEPTION 'Complete the required parts of your profile first' USING ERRCODE = 'P0001', HINT = 'incomplete';
  END IF;
  IF (v ->> 'can_ask_from')::timestamptz > now() THEN
    RAISE EXCEPTION 'You can ask again from %', to_char((v ->> 'can_ask_from')::timestamptz AT TIME ZONE 'UTC', 'FMDD Mon YYYY') USING ERRCODE = 'P0001', HINT = 'wait';
  END IF;
  INSERT INTO public.verification_requests (user_id, source, consent_at) VALUES (v_me, 'manual', now())
  ON CONFLICT DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    PERFORM admin_private.verification_event(v_id, 'submitted', 'member', v_me, NULL, 'pending');
  END IF;
  RETURN public.my_verification();
END;
$$;

CREATE FUNCTION public.answer_verification(p_text text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me uuid := auth.uid();
  v_text text := btrim(p_text, E' \t\r\n');
  r public.verification_requests;
  v_to text;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  PERFORM admin_private.suspension_error(v_me);
  IF coalesce(char_length(v_text), 0) NOT BETWEEN 5 AND 2000 THEN
    RAISE EXCEPTION 'Write 5 to 2000 characters' USING ERRCODE = 'P0001', HINT = 'invalid';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || v_me, 0));
  SELECT * INTO r FROM public.verification_requests WHERE user_id = v_me AND status = 'needs_info' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The SINC team is not waiting for information from you' USING ERRCODE = 'P0001', HINT = 'invalid'; END IF;
  v_to := CASE WHEN r.assigned_to IS NULL THEN 'pending' ELSE 'in_review' END;
  UPDATE public.verification_requests SET status = v_to, info_text = v_text, info_sent_at = now() WHERE id = r.id;
  PERFORM admin_private.verification_event(r.id, 'info_sent', 'member', v_me, 'needs_info', v_to, v_text);
  RETURN public.my_verification();
END;
$$;

CREATE FUNCTION public.set_verification_preference(p_automatic boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF p_automatic IS NULL THEN RAISE EXCEPTION 'Choose how to ask' USING ERRCODE = 'P0001', HINT = 'invalid'; END IF;
  INSERT INTO public.verification_preferences (user_id, automatic) VALUES (auth.uid(), p_automatic)
  ON CONFLICT (user_id) DO UPDATE SET automatic = excluded.automatic, updated_at = now();
  -- Switched on with a complete profile: it is sent now.
  PERFORM app_private.submit_if_complete(auth.uid());
  RETURN public.my_verification();
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- 6. The team's work
-- ---------------------------------------------------------------------------------------------
-- Every decision goes through here, from the verification page and from the member page alike.
CREATE FUNCTION public.admin_verification_decide(p_id uuid, p_decision text, p_message text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_me uuid := auth.uid();
  v_user uuid;
  r public.verification_requests;
  v_owner boolean;
  v_message text := admin_private.clean_reason(p_message);
  v_note text := admin_private.clean_reason(p_note);
  v_action text := CASE p_decision WHEN 'start' THEN 'start_verification' WHEN 'ask_info' THEN 'ask_verification_info' WHEN 'approve' THEN 'verify_member'
    WHEN 'decline' THEN 'decline_verification' WHEN 'revoke' THEN 'remove_verification' END;
  v_to text := CASE p_decision WHEN 'start' THEN 'in_review' WHEN 'ask_info' THEN 'needs_info' WHEN 'approve' THEN 'approved' WHEN 'decline' THEN 'declined' WHEN 'revoke' THEN 'revoked' END;
  v_event text := CASE p_decision WHEN 'start' THEN 'started' WHEN 'ask_info' THEN 'info_requested' WHEN 'approve' THEN 'approved' WHEN 'decline' THEN 'declined' WHEN 'revoke' THEN 'revoked' END;
BEGIN
  SELECT user_id INTO v_user FROM public.verification_requests WHERE id = p_id;
  v_no := admin_private.refuse(CASE p_decision WHEN 'revoke' THEN 'revoke_verification' ELSE 'decide_verification' END, v_user);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_action IS NULL THEN RETURN admin_private.fail('invalid', 'Choose what to do'); END IF;
  IF v_user IS NULL THEN RETURN admin_private.fail('invalid', 'This request no longer exists'); END IF;
  IF v_user = v_me THEN RETURN admin_private.fail('not_allowed', 'Someone else on the team has to decide about your own badge'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || v_user, 0));
  IF admin_private.done_before(v_action) THEN RETURN jsonb_build_object('ok', true); END IF;
  SELECT * INTO r FROM public.verification_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This request no longer exists'); END IF;
  v_owner := admin_private.denial('override_verification') IS NULL;

  IF p_decision IN ('ask_info', 'decline', 'revoke') AND v_message IS NULL THEN
    RETURN admin_private.fail('reason_needed', 'Write what the member is told, 5 to 1000 characters');
  END IF;
  IF p_decision = 'approve' AND v_note IS NULL THEN RETURN admin_private.fail('reason_needed', 'Write how you checked, 5 to 1000 characters'); END IF;
  IF nullif(btrim(p_note), '') IS NOT NULL AND v_note IS NULL THEN RETURN admin_private.fail('invalid', 'Notes have 5 to 1000 characters'); END IF;

  IF p_decision = 'revoke' THEN
    IF r.status <> 'approved' THEN RETURN admin_private.fail('invalid', 'This member does not have the badge from this request'); END IF;
  ELSIF p_decision = 'approve' AND r.status = 'declined' THEN
    IF NOT v_owner THEN
      PERFORM admin_private.write_log(v_action, v_user, NULL, jsonb_build_object('why', 'override', 'request', p_id), 'refused');
      RETURN admin_private.fail('not_allowed', 'Only an owner can approve what was declined');
    END IF;
    IF EXISTS (SELECT 1 FROM public.verification_requests n WHERE n.user_id = v_user AND n.id <> p_id AND (n.created_at, n.id) > (r.created_at, r.id)) THEN
      RETURN admin_private.fail('invalid', 'This member has a newer request. Decide about that one.');
    END IF;
  ELSIF r.status NOT IN ('pending', 'in_review', 'needs_info') THEN
    RETURN admin_private.fail('invalid', 'This request was already decided');
  ELSIF r.assigned_to <> v_me AND admin_private.denial('assign_verification') IS NOT NULL THEN
    PERFORM admin_private.write_log(v_action, v_user, NULL, jsonb_build_object('why', 'assigned', 'request', p_id), 'refused');
    RETURN admin_private.fail('not_allowed', '@' || coalesce(admin_private.username_of(r.assigned_to), 'someone') || ' is reviewing this request');
  END IF;
  IF p_decision = 'start' AND r.status = 'in_review' AND r.assigned_to IS NOT NULL THEN RETURN admin_private.fail('invalid', 'This review has already started'); END IF;
  IF p_decision = 'ask_info' AND r.status = 'needs_info' THEN RETURN admin_private.fail('invalid', 'The member was already asked and has not answered yet'); END IF;
  IF p_decision = 'approve' THEN
    IF public.is_suspended(v_user) THEN RETURN admin_private.fail('invalid', 'This account is suspended, so it cannot get the badge'); END IF;
    IF NOT v_owner AND app_private.steps_percent(app_private.profile_steps(v_user)) < 100 THEN
      RETURN admin_private.fail('invalid', 'This profile is no longer complete. Ask the member to complete it first.');
    END IF;
  END IF;

  UPDATE public.verification_requests SET status = v_to,
    assigned_to = coalesce(r.assigned_to, v_me),
    decided_by = CASE WHEN p_decision IN ('approve', 'decline', 'revoke') THEN v_me ELSE decided_by END,
    decided_at = CASE WHEN p_decision IN ('approve', 'decline', 'revoke') THEN now() ELSE decided_at END,
    member_message = CASE WHEN p_decision IN ('ask_info', 'decline', 'revoke') THEN v_message WHEN p_decision = 'approve' THEN NULL ELSE member_message END
  WHERE id = p_id;
  PERFORM admin_private.verification_event(p_id, v_event, 'team', v_me, r.status, v_to, v_message, v_note, CASE WHEN r.assigned_to IS NULL THEN v_me END);
  IF p_decision <> 'start' THEN
    PERFORM admin_private.tell_member(v_user, CASE p_decision
      WHEN 'approve' THEN 'Your profile is verified. The badge is now next to your name.'
      WHEN 'ask_info' THEN 'The SINC team needs more information for your verified badge. ' || v_message || ' You can answer on your profile.'
      WHEN 'decline' THEN 'Your request for the verified badge was declined. ' || v_message
      ELSE 'Your verified badge was removed. ' || v_message END);
  END IF;
  PERFORM admin_private.write_log(v_action, v_user, coalesce(v_message, v_note), jsonb_build_object('request', p_id, 'from', r.status, 'to', v_to));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- To yourself, to someone else, or (NULL) back to the queue.
CREATE FUNCTION public.admin_verification_assign(p_id uuid, p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_me uuid := auth.uid();
  v_user uuid;
  r public.verification_requests;
  v_lead boolean;
BEGIN
  SELECT user_id INTO v_user FROM public.verification_requests WHERE id = p_id;
  v_no := admin_private.refuse(CASE WHEN p_user_id IS NULL OR p_user_id = v_me THEN 'decide_verification' ELSE 'assign_verification' END, v_user);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_user IS NULL THEN RETURN admin_private.fail('invalid', 'This request no longer exists'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || v_user, 0));
  IF admin_private.done_before('assign_verification') THEN RETURN jsonb_build_object('ok', true); END IF;
  SELECT * INTO r FROM public.verification_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This request no longer exists'); END IF;
  v_lead := admin_private.denial('assign_verification') IS NULL;
  IF r.status NOT IN ('pending', 'in_review', 'needs_info') THEN RETURN admin_private.fail('invalid', 'This request was already decided'); END IF;
  IF r.assigned_to IS NOT DISTINCT FROM p_user_id THEN RETURN jsonb_build_object('ok', true); END IF;
  IF r.assigned_to <> v_me AND NOT v_lead THEN
    PERFORM admin_private.write_log('assign_verification', v_user, NULL, jsonb_build_object('why', 'assigned', 'request', p_id), 'refused');
    RETURN admin_private.fail('not_allowed', 'Only an owner can take a request from someone else');
  END IF;
  IF p_user_id = v_user THEN RETURN admin_private.fail('invalid', 'Nobody reviews their own request'); END IF;
  IF p_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.team_members t JOIN admin_private.permissions p ON p.action = 'decide_verification'
      WHERE t.user_id = p_user_id AND t.status = 'active' AND t.role = ANY (p.roles)) THEN
    RETURN admin_private.fail('invalid', 'This person cannot review requests');
  END IF;
  UPDATE public.verification_requests SET assigned_to = p_user_id, status = CASE WHEN p_user_id IS NULL AND status = 'in_review' THEN 'pending' ELSE status END WHERE id = p_id;
  PERFORM admin_private.verification_event(p_id, CASE WHEN p_user_id IS NULL THEN 'released' ELSE 'assigned' END, 'team', v_me, r.status,
    CASE WHEN p_user_id IS NULL AND r.status = 'in_review' THEN 'pending' ELSE r.status END, NULL, NULL, p_user_id);
  PERFORM admin_private.write_log('assign_verification', v_user, NULL,
    jsonb_build_object('request', p_id, 'from', admin_private.username_of(r.assigned_to), 'to', admin_private.username_of(p_user_id)));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE FUNCTION public.admin_verification_note(p_id uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  r public.verification_requests;
  v_note text := admin_private.clean_reason(p_note);
BEGIN
  SELECT * INTO r FROM public.verification_requests WHERE id = p_id;
  v_no := admin_private.refuse('decide_verification', r.user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF r.id IS NULL THEN RETURN admin_private.fail('invalid', 'This request no longer exists'); END IF;
  IF r.user_id = auth.uid() THEN RETURN admin_private.fail('not_allowed', 'This is your own request'); END IF;
  IF v_note IS NULL THEN RETURN admin_private.fail('reason_needed', 'Write a note of 5 to 1000 characters'); END IF;
  IF admin_private.done_before('note_verification') THEN RETURN jsonb_build_object('ok', true); END IF;
  IF admin_private.too_many('verification_note', 60, 3600) THEN RETURN admin_private.fail('slow_down'); END IF;
  PERFORM admin_private.verification_event(p_id, 'note', 'team', auth.uid(), r.status, r.status, NULL, v_note);
  PERFORM admin_private.write_log('note_verification', r.user_id, NULL, jsonb_build_object('request', p_id));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE FUNCTION public.admin_verification_mode(p_mode text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb := admin_private.refuse('change_verification_mode');
  v_old text;
BEGIN
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('manual', 'automatic', 'both') THEN RETURN admin_private.fail('invalid', 'Choose how requests are sent'); END IF;
  SELECT mode INTO v_old FROM admin_private.verification_settings FOR UPDATE;
  IF v_old = p_mode THEN RETURN jsonb_build_object('ok', true); END IF;
  UPDATE admin_private.verification_settings SET mode = p_mode, updated_at = now(), updated_by = auth.uid() WHERE mode = v_old; -- the API refuses an update without WHERE
  PERFORM admin_private.write_log('change_verification_mode', NULL, NULL, jsonb_build_object('from', v_old, 'to', p_mode));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- A given badge, a taken badge or an answered request, from the member page.
CREATE OR REPLACE FUNCTION public.admin_set_verified(p_user_id uuid, p_verified boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_reason text := admin_private.clean_reason(p_reason);
  v_has boolean;
  v_open uuid;
  v_id uuid;
BEGIN
  v_no := admin_private.refuse('give_badge', p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF p_user_id = auth.uid() THEN RETURN admin_private.fail('not_allowed', 'Someone else on the team has to decide about your own badge'); END IF;
  IF p_verified IS NULL THEN RETURN admin_private.fail('invalid', 'Choose what to do'); END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || p_user_id, 0));
  SELECT is_verified INTO v_has FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This account no longer exists'); END IF;
  IF admin_private.done_before('verify_member') OR admin_private.done_before('remove_verification') OR admin_private.done_before('decline_verification') THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  SELECT id INTO v_open FROM public.verification_requests WHERE user_id = p_user_id AND status IN ('pending', 'in_review', 'needs_info');
  IF p_verified AND v_has THEN RETURN admin_private.fail('invalid', 'This member already has the badge'); END IF;
  IF p_verified AND v_open IS NOT NULL THEN RETURN public.admin_verification_decide(v_open, 'approve', NULL, v_reason); END IF;
  IF NOT p_verified AND v_has THEN
    SELECT id INTO v_id FROM public.verification_requests WHERE user_id = p_user_id AND status = 'approved' ORDER BY decided_at DESC LIMIT 1;
    RETURN public.admin_verification_decide(v_id, 'revoke', v_reason, NULL);
  END IF;
  IF NOT p_verified THEN
    IF v_open IS NULL THEN RETURN admin_private.fail('invalid', 'This member has no badge and did not ask for one'); END IF;
    RETURN public.admin_verification_decide(v_open, 'decline', v_reason, NULL);
  END IF;
  IF public.is_suspended(p_user_id) THEN RETURN admin_private.fail('invalid', 'This account is suspended, so it cannot get the badge'); END IF;
  INSERT INTO public.verification_requests (user_id, status, source, assigned_to, decided_by, decided_at)
  VALUES (p_user_id, 'approved', 'team', auth.uid(), auth.uid(), now()) RETURNING id INTO v_id;
  PERFORM admin_private.verification_event(v_id, 'approved', 'team', auth.uid(), NULL, 'approved', NULL, v_reason);
  PERFORM admin_private.tell_member(p_user_id, 'Your profile is verified. The badge is now next to your name.');
  PERFORM admin_private.write_log('verify_member', p_user_id, v_reason, jsonb_build_object('request', v_id, 'to', 'approved'));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Someone who can no longer review gives their requests back to the queue.
CREATE FUNCTION admin_private.release_requests() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status = 'active' AND NEW.role = ANY (SELECT unnest(roles) FROM admin_private.permissions WHERE action = 'decide_verification') THEN
    RETURN NULL;
  END IF;
  FOR r IN SELECT id, status FROM public.verification_requests WHERE assigned_to = OLD.user_id AND status IN ('pending', 'in_review', 'needs_info') LOOP
    UPDATE public.verification_requests SET assigned_to = NULL, status = CASE status WHEN 'in_review' THEN 'pending' ELSE status END WHERE id = r.id;
    PERFORM admin_private.verification_event(r.id, 'released', 'system', auth.uid(), r.status, CASE r.status WHEN 'in_review' THEN 'pending' ELSE r.status END);
  END LOOP;
  RETURN NULL;
END;
$$;
CREATE TRIGGER team_members_release_requests AFTER UPDATE OF status, role OR DELETE ON public.team_members
  FOR EACH ROW EXECUTE FUNCTION admin_private.release_requests();

-- ---------------------------------------------------------------------------------------------
-- 7. What the team sees
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION admin_private.verification_over_time(p_unit text, p_count integer, p_zone text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH steps AS (
    SELECT s AS step FROM generate_series(
      date_trunc(p_unit, now() AT TIME ZONE p_zone) - (p_count - 1) * ('1 ' || p_unit)::interval,
      date_trunc(p_unit, now() AT TIME ZONE p_zone), ('1 ' || p_unit)::interval) s
  ),
  e AS (
    SELECT date_trunc(p_unit, created_at AT TIME ZONE p_zone) AS step, count(*) FILTER (WHERE event = 'submitted') AS submitted,
      count(*) FILTER (WHERE event = 'approved') AS approved, count(*) FILTER (WHERE event = 'declined') AS declined
    FROM public.verification_events
    WHERE event IN ('submitted', 'approved', 'declined') AND created_at >= (SELECT min(step) AT TIME ZONE p_zone FROM steps) GROUP BY 1
  )
  SELECT jsonb_agg(jsonb_build_object('from', to_char(s.step, 'YYYY-MM-DD'), 'submitted', coalesce(e.submitted, 0), 'approved', coalesce(e.approved, 0), 'declined', coalesce(e.declined, 0)) ORDER BY s.step)
  FROM steps s LEFT JOIN e USING (step);
$$;

CREATE FUNCTION public.admin_verification_figures(p_zone text DEFAULT 'UTC') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_zone text := coalesce(p_zone, 'UTC');
  v_today timestamptz;
BEGIN
  PERFORM admin_private.require('view_verification');
  BEGIN
    PERFORM now() AT TIME ZONE v_zone;
  EXCEPTION WHEN invalid_parameter_value THEN
    v_zone := 'UTC'; -- a time zone this database does not know
  END;
  v_today := date_trunc('day', now() AT TIME ZONE v_zone) AT TIME ZONE v_zone;
  RETURN (
    SELECT jsonb_build_object(
      'members', (SELECT count(*) FROM public.profiles),
      'verified', (SELECT count(*) FROM public.profiles WHERE is_verified),
      -- Everything the list "all" shows; a badge the team gave without being asked is in it, but is not a new request below.
      'total', count(*),
      'status', jsonb_build_object('pending', count(*) FILTER (WHERE status = 'pending'), 'in_review', count(*) FILTER (WHERE status = 'in_review'),
        'needs_info', count(*) FILTER (WHERE status = 'needs_info'), 'approved', count(*) FILTER (WHERE status = 'approved'),
        'declined', count(*) FILTER (WHERE status = 'declined'), 'revoked', count(*) FILTER (WHERE status = 'revoked')),
      'mine', count(*) FILTER (WHERE assigned_to = auth.uid() AND status IN ('pending', 'in_review', 'needs_info')),
      'unassigned', count(*) FILTER (WHERE assigned_to IS NULL AND status IN ('pending', 'in_review', 'needs_info')),
      'oldest_open_at', min(created_at) FILTER (WHERE status IN ('pending', 'in_review')),
      'submitted', jsonb_build_object('today', count(*) FILTER (WHERE source <> 'team' AND created_at >= v_today),
        'week', count(*) FILTER (WHERE source <> 'team' AND created_at > now() - interval '7 days'), 'month', count(*) FILTER (WHERE source <> 'team' AND created_at > now() - interval '30 days')),
      -- From sending to the decision, for requests decided in the last 30 days.
      'average_seconds', extract(epoch FROM avg(decided_at - created_at) FILTER (WHERE source <> 'team' AND status IN ('approved', 'declined') AND decided_at > now() - interval '30 days'))::bigint,
      'decided', (SELECT jsonb_build_object(
          'approved', jsonb_build_object('today', count(*) FILTER (WHERE e.event = 'approved' AND e.created_at >= v_today), 'week', count(*) FILTER (WHERE e.event = 'approved' AND e.created_at > now() - interval '7 days'), 'month', count(*) FILTER (WHERE e.event = 'approved')),
          'declined', jsonb_build_object('today', count(*) FILTER (WHERE e.event = 'declined' AND e.created_at >= v_today), 'week', count(*) FILTER (WHERE e.event = 'declined' AND e.created_at > now() - interval '7 days'), 'month', count(*) FILTER (WHERE e.event = 'declined')))
        FROM public.verification_events e WHERE e.event IN ('approved', 'declined') AND e.created_at > now() - interval '30 days'),
      'over_time', jsonb_build_object('day', admin_private.verification_over_time('day', 30, v_zone), 'week', admin_private.verification_over_time('week', 12, v_zone), 'month', admin_private.verification_over_time('month', 12, v_zone)),
      'mode', (SELECT mode FROM admin_private.verification_settings))
    FROM public.verification_requests);
END;
$$;

CREATE FUNCTION public.admin_verification_requests(p_filter text DEFAULT 'open', p_search text DEFAULT NULL, p_sort text DEFAULT 'oldest', p_page integer DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_search text := nullif(lower(btrim(p_search, ' @')), '');
  v_like text := '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_page integer := least(greatest(coalesce(p_page, 1), 1), 10000);
BEGIN
  PERFORM admin_private.require('view_verification');
  PERFORM admin_private.limit_reads('verification_requests', 120);
  RETURN (
    WITH found AS (
      SELECT r.*, p.name, p.username, p.created_at AS account_created_at, a.username AS assigned_username
      FROM public.verification_requests r JOIN public.profiles p ON p.id = r.user_id LEFT JOIN public.profiles a ON a.id = r.assigned_to
      WHERE CASE coalesce(p_filter, 'open')
          WHEN 'all' THEN true
          WHEN 'open' THEN r.status IN ('pending', 'in_review', 'needs_info')
          WHEN 'mine' THEN r.assigned_to = auth.uid() AND r.status IN ('pending', 'in_review', 'needs_info')
          WHEN 'unassigned' THEN r.assigned_to IS NULL AND r.status IN ('pending', 'in_review', 'needs_info')
          -- "to:username": what one reviewer has to do.
          ELSE CASE WHEN p_filter LIKE 'to:%' THEN a.username = substr(p_filter, 4) AND r.status IN ('pending', 'in_review', 'needs_info') ELSE r.status = p_filter END END
        AND (v_search IS NULL OR lower(p.username) LIKE v_like OR lower(p.name) LIKE v_like)
    ), shown AS (
      SELECT f.*, row_number() OVER (ORDER BY
        CASE p_sort WHEN 'status' THEN array_position('{pending,in_review,needs_info,declined,approved,revoked}'::text[], f.status) END,
        CASE p_sort WHEN 'assigned' THEN coalesce(f.assigned_username, '') END,
        CASE p_sort WHEN 'decided' THEN f.decided_at END DESC NULLS LAST,
        CASE p_sort WHEN 'newest' THEN f.created_at END DESC,
        f.created_at, f.id) AS n
      FROM found f
    )
    SELECT jsonb_build_object('total', (SELECT count(*) FROM found), 'page', v_page, 'page_size', 25,
      'items', coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'person', admin_private.person(s.user_id), 'account_created_at', s.account_created_at,
        'completion', app_private.steps_percent(app_private.profile_steps(s.user_id)), 'submitted_at', s.created_at, 'source', s.source, 'status', s.status,
        'assigned_to', s.assigned_username, 'mine', coalesce(s.assigned_to = auth.uid(), false), 'answered', s.info_sent_at IS NOT NULL AND s.status IN ('pending', 'in_review'),
        'updated_at', s.updated_at, 'decided_at', s.decided_at) ORDER BY s.n), '[]'::jsonb))
    FROM shown s WHERE s.n > (v_page - 1) * 25 AND s.n <= v_page * 25);
END;
$$;

CREATE FUNCTION public.admin_verification_request(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.verification_requests;
  p public.profiles;
BEGIN
  PERFORM admin_private.require('view_verification');
  PERFORM admin_private.limit_reads('verification_request', 120);
  SELECT * INTO r FROM public.verification_requests WHERE id = p_id;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This request no longer exists'); END IF;
  -- Nobody reads what is written about their own request.
  IF r.user_id = auth.uid() THEN RETURN admin_private.fail('not_allowed', 'This is your own request. Someone else on the team decides about it.'); END IF;
  SELECT * INTO p FROM public.profiles WHERE id = r.user_id;
  RETURN jsonb_build_object(
    'id', r.id, 'status', r.status, 'source', r.source, 'submitted_at', r.created_at, 'updated_at', r.updated_at, 'decided_at', r.decided_at,
    'person', admin_private.person(p.id), 'account_created_at', p.created_at, 'is_verified', p.is_verified, 'is_private', p.is_private,
    'suspended', public.is_suspended(p.id),
    'steps', app_private.profile_steps(p.id), 'completion', app_private.steps_percent(app_private.profile_steps(p.id)),
    -- A private profile is shown only to a team its owner agreed to. A location is never shown, only whether there is one.
    'profile', CASE WHEN p.is_private AND r.consent_at IS NULL THEN NULL ELSE jsonb_build_object('headline', p.role, 'bio', p.bio, 'profession_type', p.profession_type,
      'skills', to_jsonb(coalesce(p.skills, '{}')), 'domains', to_jsonb(coalesce(p.domains, '{}')),
      'links', to_jsonb(array_remove(ARRAY[nullif(p.portfolio_url, ''), nullif(p.github_url, ''), nullif(p.linkedin_url, '')], NULL))) END,
    'assigned_to', CASE WHEN r.assigned_to IS NOT NULL THEN jsonb_build_object('id', r.assigned_to, 'username', admin_private.username_of(r.assigned_to)) END,
    'question', CASE WHEN r.status = 'needs_info' THEN r.member_message END, 'info_text', r.info_text, 'info_sent_at', r.info_sent_at,
    'newest', NOT EXISTS (SELECT 1 FROM public.verification_requests n WHERE n.user_id = r.user_id AND (n.created_at, n.id) > (r.created_at, r.id)),
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.created_at, 'event', e.event, 'by', e.actor_username, 'by_kind', e.actor_kind,
        'from', e.from_status, 'to', e.to_status, 'message', e.message, 'note', e.internal_note, 'assigned_to', e.assigned_username) ORDER BY e.created_at DESC, e.id), '[]'::jsonb)
      FROM public.verification_events e WHERE e.request_id = r.id),
    'earlier', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'submitted_at', o.created_at, 'decided_at', o.decided_at, 'message', o.member_message,
        'decided_by', admin_private.username_of(o.decided_by)) ORDER BY o.created_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.verification_requests x WHERE x.user_id = r.user_id AND x.id <> r.id ORDER BY x.created_at DESC LIMIT 20) o));
END;
$$;

-- Who can review, what they have waiting and what they decided.
CREATE FUNCTION public.admin_verification_team() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM admin_private.require('view_verification_team');
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object('person', admin_private.person(t.user_id), 'role', t.role,
      'waiting', (SELECT count(*) FROM public.verification_requests r WHERE r.assigned_to = t.user_id AND r.status IN ('pending', 'in_review')),
      'needs_info', (SELECT count(*) FROM public.verification_requests r WHERE r.assigned_to = t.user_id AND r.status = 'needs_info'),
      'approved', d.approved, 'declined', d.declined, 'asked', d.asked, 'last_at', d.last_at,
      'average_seconds', (SELECT extract(epoch FROM avg(r.decided_at - r.created_at))::bigint FROM public.verification_requests r
        WHERE r.decided_by = t.user_id AND r.source <> 'team' AND r.status IN ('approved', 'declined') AND r.decided_at > now() - interval '30 days'))
      ORDER BY (t.role = 'verification_team') DESC, array_position('{owner,moderator}'::text[], t.role), admin_private.username_of(t.user_id)), '[]'::jsonb)
    FROM public.team_members t
    JOIN admin_private.permissions p ON p.action = 'decide_verification' AND t.role = ANY (p.roles)
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE e.event = 'approved') AS approved, count(*) FILTER (WHERE e.event = 'declined') AS declined,
        count(*) FILTER (WHERE e.event = 'info_requested') AS asked, max(e.created_at) AS last_at
      FROM public.verification_events e WHERE e.actor_kind = 'team' AND e.actor_id = t.user_id AND e.created_at > now() - interval '30 days') d
    WHERE t.status = 'active');
END;
$$;

-- What is new for this person: requests nobody took, answers to them, and what an owner gave them. Read from the
-- history itself, so a notice cannot get lost while the request is there.
CREATE FUNCTION public.admin_verification_news(p_seen boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_seen timestamptz;
  v jsonb;
BEGIN
  PERFORM admin_private.require('view_verification');
  SELECT greatest(coalesce((SELECT s.seen_at FROM admin_private.verification_seen s WHERE s.user_id = t.user_id), t.accepted_at, t.created_at), now() - interval '30 days')
    INTO v_seen FROM public.team_members t WHERE t.user_id = auth.uid();
  SELECT jsonb_build_object('unread', count(*) FILTER (WHERE x.unread), 'items', coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at DESC), '[]'::jsonb)) INTO v FROM (
    SELECT e.id, e.request_id, e.created_at AS at, e.event, admin_private.username_of(r.user_id) AS username, e.created_at > v_seen AS unread
    FROM public.verification_events e JOIN public.verification_requests r ON r.id = e.request_id
    WHERE e.created_at > now() - interval '30 days' AND e.actor_id IS DISTINCT FROM auth.uid() AND r.user_id <> auth.uid()
      AND r.status IN ('pending', 'in_review', 'needs_info')
      AND CASE e.event WHEN 'assigned' THEN e.assigned_to = auth.uid() AND r.assigned_to = auth.uid()
        WHEN 'submitted' THEN r.assigned_to IS NULL
        WHEN 'info_sent' THEN coalesce(r.assigned_to = auth.uid(), true) ELSE false END
    ORDER BY e.created_at DESC LIMIT 20) x;
  IF p_seen THEN
    INSERT INTO admin_private.verification_seen (user_id, seen_at) VALUES (auth.uid(), now())
    ON CONFLICT (user_id) DO UPDATE SET seen_at = excluded.seen_at;
  END IF;
  RETURN v;
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. The new role in the functions for the team, and requests in any open state on the member page
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_change_role(p_user_id uuid, p_role text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_no jsonb;
  v_old text;
  v_reason text := admin_private.clean_reason(p_reason);
BEGIN
  v_no := admin_private.refuse('change_role', p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  IF p_role IS NULL OR p_role NOT IN ('owner', 'moderator', 'support', 'verification_team') THEN
    RETURN admin_private.fail('invalid', 'Choose owner, moderator, support or verification team');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sinc_admin_owners'));
  SELECT role INTO v_old FROM public.team_members WHERE user_id = p_user_id AND status <> 'revoked' FOR UPDATE;
  IF v_old IS NULL THEN RETURN admin_private.fail('invalid', 'This person is not on the team'); END IF;
  IF v_old = p_role THEN RETURN admin_private.fail('invalid', 'They already have this role'); END IF;
  IF v_old = 'owner' AND admin_private.is_last_owner(p_user_id) THEN
    PERFORM admin_private.write_log('change_role', p_user_id, v_reason, '{"why":"last_owner"}', 'refused');
    RETURN admin_private.fail('last_owner', 'SINC needs at least one owner. Add another owner first.');
  END IF;
  UPDATE public.team_members SET role = p_role WHERE user_id = p_user_id;
  PERFORM admin_private.write_log('change_role', p_user_id, v_reason, jsonb_build_object('from', v_old, 'to', p_role));
  RETURN jsonb_build_object('ok', true);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_invite(p_username text, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid;
  v_no jsonb;
BEGIN
  v_no := admin_private.refuse('invite_member');
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF admin_private.too_many('invite', 20, 3600) THEN RETURN admin_private.fail('slow_down'); END IF;
  IF p_role IS NULL OR p_role NOT IN ('owner', 'moderator', 'support', 'verification_team') THEN
    RETURN admin_private.fail('invalid', 'Choose owner, moderator, support or verification team');
  END IF;
  SELECT id INTO v_user FROM public.profiles WHERE lower(username) = lower(btrim(p_username, ' @'));
  IF v_user IS NULL THEN
    RETURN admin_private.fail('invalid', 'No SINC member has that username');
  END IF;
  IF admin_private.is_team(v_user) THEN
    RETURN admin_private.fail('invalid', 'This person is already on the team or invited');
  END IF;
  IF public.is_suspended(v_user) THEN
    RETURN admin_private.fail('invalid', 'This member is suspended');
  END IF;
  INSERT INTO public.team_members (user_id, role, status, added_by, setup_expires_at)
  VALUES (v_user, p_role, 'invited', auth.uid(), now() + interval '7 days')
  ON CONFLICT (user_id) DO UPDATE SET role = excluded.role, status = 'invited', added_by = excluded.added_by, created_at = now(),
    setup_expires_at = excluded.setup_expires_at, accepted_at = NULL, revoked_at = NULL, authenticator_verified_at = NULL;
  INSERT INTO public.member_notices (user_id, kind, message, created_by)
  VALUES (v_user, 'team', format('You are invited to the SINC team as %s. On a computer, open /admin on the SINC website within 7 days and set up an authenticator app.', replace(p_role, 'verification_team', 'verification reviewer')), auth.uid());
  PERFORM admin_private.write_log('invite_member', v_user, NULL, jsonb_build_object('role', p_role));
  RETURN jsonb_build_object('ok', true);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_member(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  p public.profiles;
  v_email text;
  v_confirmed boolean;
  v_reports boolean;
BEGIN
  PERFORM admin_private.require('view_member');
  PERFORM admin_private.limit_reads('view_member', 120);
  SELECT * INTO p FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This account no longer exists'); END IF;
  SELECT u.email, u.email_confirmed_at IS NOT NULL INTO v_email, v_confirmed FROM auth.users u WHERE u.id = p_user_id;
  v_reports := admin_private.denial('view_reports') IS NULL;
  RETURN jsonb_build_object(
    'person', admin_private.person(p.id),
    'created_at', p.created_at,
    'email_confirmed', v_confirmed,
    'email', CASE WHEN admin_private.denial('view_email') IS NULL THEN v_email END,
    'is_private', p.is_private, 'is_verified', p.is_verified,
    'verification_requested_at', (SELECT v.created_at FROM public.verification_requests v WHERE v.user_id = p.id AND v.status IN ('pending', 'in_review', 'needs_info')),
    'verification_request', (SELECT jsonb_build_object('id', v.id, 'status', v.status) FROM public.verification_requests v WHERE v.user_id = p.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1),
    -- What a private account shows only to its followers stays with them.
    'profile', CASE WHEN p.is_private THEN NULL ELSE jsonb_build_object('role', p.role, 'bio', p.bio, 'domains', p.domains,
      'links', to_jsonb(array_remove(ARRAY[nullif(p.portfolio_url, ''), nullif(p.github_url, ''), nullif(p.linkedin_url, '')], NULL))) END,
    'suspension', admin_private.current_suspension(p.id),
    'warnings', (SELECT count(*) FROM public.member_notices n WHERE n.user_id = p.id AND n.kind = 'warning'),
    'suspensions', (SELECT count(*) FROM public.member_suspensions s WHERE s.user_id = p.id),
    'history', CASE WHEN v_reports THEN admin_private.member_history(p.id, 50) END,
    'reports', CASE WHEN v_reports THEN (
      SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at DESC), '[]'::jsonb) FROM (
        SELECT r.target_type, r.target_id, max(r.created_at) AS at, count(*) AS reports, array_agg(DISTINCT r.reason) AS reasons,
          CASE WHEN bool_or(r.status IN ('open', 'reviewing')) THEN 'waiting' WHEN bool_or(r.status = 'escalated') THEN 'owner' ELSE 'completed' END AS state
        FROM public.content_reports r WHERE r.target_user_id = p.id
        GROUP BY r.target_type, r.target_id ORDER BY max(r.created_at) DESC LIMIT 20
      ) x) END
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_team()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM admin_private.require('view_team');
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id', t.user_id, 'username', p.username, 'name', p.name, 'avatar_url', p.avatar_url, 'role', t.role,
      'status', CASE WHEN t.authenticator_verified_at IS NULL AND t.setup_expires_at < now() THEN 'expired' ELSE t.status END,
      'authenticator', t.authenticator_verified_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = t.user_id AND f.status = 'verified'),
      'added_by', admin_private.username_of(t.added_by), 'created_at', t.created_at, 'accepted_at', t.accepted_at,
      'setup_expires_at', t.setup_expires_at, 'last_owner', admin_private.is_last_owner(t.user_id)
    ) ORDER BY array_position('{owner,moderator,support,verification_team}'::text[], t.role), p.username), '[]'::jsonb)
    FROM public.team_members t LEFT JOIN public.profiles p ON p.id = t.user_id
    WHERE t.status <> 'revoked'
  );
END;
$function$
;

-- ---------------------------------------------------------------------------------------------
-- 9. Who may call what
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'public' AND (p.proname LIKE 'admin_verification_%' OR p.proname IN ('my_verification', 'request_verification', 'answer_verification', 'set_verification_preference')))
       OR (n.nspname = 'admin_private' AND (p.proname LIKE '%verification%' OR p.proname IN ('tell_member', 'release_requests')))
       OR (n.nspname = 'app_private' AND p.proname IN ('profile_steps', 'steps_percent', 'submit_if_complete', 'profile_saved'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    IF f::text ~ '^(admin_verification_|my_verification|request_verification|answer_verification|set_verification_preference)' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
    END IF;
  END LOOP;
END;
$$;
