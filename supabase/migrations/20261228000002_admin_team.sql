-- Admin area, part 1: team, permissions, the one permission check, activity log, server operations.
--
-- * Nobody reads or writes the tables below directly, not even the service role: only functions do.
-- * admin_private is not an API schema, so nothing in it can be called from outside.
-- * Reads call admin_private.require(), which raises. Changes call admin_private.refuse(), which
--   returns the reason, so that a refused attempt stays in the log instead of being rolled back.

CREATE SCHEMA IF NOT EXISTS admin_private;
REVOKE ALL ON SCHEMA admin_private FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA admin_private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 1. Tables ---------------------------------------------------------------------------------------

CREATE TABLE public.team_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'moderator', 'support')),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'revoked')),
  -- Text and no foreign key: the row must not change when the person who added them leaves.
  added_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Until when an authenticator can be set up. NULL for the first owner.
  setup_expires_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  -- When the first code from their current authenticator was accepted. No secret is stored here.
  authenticator_verified_at timestamptz
);
CREATE INDEX team_members_role_idx ON public.team_members (role) WHERE status = 'active';

CREATE TABLE public.admin_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Ids and names are copies without foreign keys, so entries survive account deletion.
  actor_id uuid,
  actor_username text,
  actor_role text,
  action text NOT NULL,
  target_id uuid,
  target_username text,
  reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  result text NOT NULL DEFAULT 'done' CHECK (result IN ('done', 'started', 'failed', 'refused')),
  request_id uuid NOT NULL
);
CREATE INDEX admin_log_created_idx ON public.admin_log (created_at DESC, id DESC);
CREATE INDEX admin_log_actor_idx ON public.admin_log (actor_id, created_at DESC);
CREATE INDEX admin_log_target_idx ON public.admin_log (target_id, created_at DESC);
CREATE INDEX admin_log_request_idx ON public.admin_log (request_id);
CREATE INDEX admin_log_content_idx ON public.admin_log ((details ->> 'content_id'), created_at DESC) WHERE details ? 'content_id';

-- Work the database cannot do itself (login service, files, email). The server runs it by id.
CREATE TABLE public.admin_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('reset_authenticator', 'block_login', 'unblock_login', 'delete_files', 'delete_account', 'send_password_reset', 'send_confirmation')),
  -- The permission needed to run it.
  action text NOT NULL,
  target_id uuid,
  target_username text,
  reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  request_id uuid NOT NULL
);
CREATE INDEX admin_operations_open_idx ON public.admin_operations (created_at) WHERE status <> 'done';

-- What the team tells a member: shown once when they next open SINC, until they confirm it.
CREATE TABLE public.member_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('warning', 'content_removed', 'team')),
  message text NOT NULL,
  -- For content_removed: what was removed (post, comment, ...).
  content_type text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX member_notices_user_idx ON public.member_notices (user_id, created_at DESC);

-- The source of truth for suspensions and permanent bans (ends_at is NULL).
CREATE TABLE public.member_suspensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL,
  created_by uuid,
  created_by_role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  -- Set when it is lifted, or replaced by another one. One that has simply run out keeps NULL.
  closed_at timestamptz,
  closed_by uuid,
  close_reason text
);
CREATE UNIQUE INDEX member_suspensions_one_open_idx ON public.member_suspensions (user_id) WHERE closed_at IS NULL;
CREATE INDEX member_suspensions_user_idx ON public.member_suspensions (user_id, created_at DESC);

ALTER TABLE public.member_suspensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.team_members, public.admin_log, public.admin_operations, public.member_notices, public.member_suspensions FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE public.team_members IS 'People who can use /admin. Only admin functions read or change it.';
COMMENT ON TABLE public.admin_log IS 'What the team did. Rows are only ever added.';
COMMENT ON TABLE public.member_notices IS 'Messages from the team to one member. Members read their own through my_notices().';
COMMENT ON TABLE public.admin_operations IS 'Admin work done by the server outside the database, with its outcome.';

-- 2. The log is add-only --------------------------------------------------------------------------

CREATE FUNCTION admin_private.log_is_add_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'The activity log cannot be changed' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER admin_log_no_change BEFORE UPDATE OR DELETE ON public.admin_log
  FOR EACH ROW EXECUTE FUNCTION admin_private.log_is_add_only();
CREATE TRIGGER admin_log_no_truncate BEFORE TRUNCATE ON public.admin_log
  FOR EACH STATEMENT EXECUTE FUNCTION admin_private.log_is_add_only();

-- 3. Permissions ----------------------------------------------------------------------------------

CREATE TABLE admin_private.permissions (
  action text PRIMARY KEY,
  roles text[] NOT NULL,
  -- Needs an authenticator code from the last 5 minutes.
  recent_code boolean NOT NULL DEFAULT false,
  -- Refused when the person it is about is on the team.
  protects_team boolean NOT NULL DEFAULT false
);
INSERT INTO admin_private.permissions (action, roles, recent_code, protects_team) VALUES
  ('view_dashboard',      '{owner,moderator,support}', false, false),
  ('search_members',      '{owner,moderator,support}', false, false),
  ('view_member',         '{owner,moderator,support}', false, false),
  ('view_email',          '{owner,support}',           false, false),
  ('view_reports',        '{owner,moderator}',         false, false),
  ('view_passed_reports', '{owner,moderator,support}', false, false),
  ('resolve_report',      '{owner,moderator}',         false, false),
  ('remove_content',      '{owner,moderator}',         false, true),
  ('warn_member',         '{owner,moderator}',         false, true),
  ('suspend_member',      '{owner,moderator}',         false, true),
  ('lift_suspension',     '{owner,moderator}',         false, true),
  ('ask_owner',           '{owner,moderator}',         false, false),
  ('pass_to_moderator',   '{support}',                 false, false),
  ('ban_member',          '{owner}',                   true,  true),
  ('delete_account',      '{owner}',                   true,  true),
  ('send_password_reset', '{owner,support}',           false, true),
  ('send_confirmation',   '{owner,support}',           false, true),
  ('manage_words',        '{owner,moderator}',         false, false),
  ('view_team',           '{owner}',                   false, false),
  ('invite_member',       '{owner}',                   true,  false),
  ('change_role',         '{owner}',                   true,  false),
  ('remove_team_member',  '{owner}',                   true,  false),
  ('reset_authenticator', '{owner}',                   true,  false),
  ('view_log',            '{owner,moderator,support}', false, false),
  ('view_full_log',       '{owner}',                   false, false);

-- 4. Helpers --------------------------------------------------------------------------------------

CREATE FUNCTION admin_private.username_of(p_user_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT username FROM public.profiles WHERE id = p_user_id;
$$;

/* The one answer to "is this member suspended now?". A suspension ends by itself. */
CREATE FUNCTION public.is_suspended(member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.member_suspensions s
    WHERE s.user_id = member_id AND s.closed_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now())
  );
$$;

/* On the team now: active, or invited and still able to accept. */
CREATE FUNCTION admin_private.is_team(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_members t
    WHERE t.user_id = p_user_id
      AND (t.status = 'active' OR (t.status = 'invited' AND (t.setup_expires_at IS NULL OR t.setup_expires_at > now())))
  );
$$;

/* When the caller last entered an authenticator code in this login. */
CREATE FUNCTION admin_private.last_code_at()
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT to_timestamp(max((m ->> 'timestamp')::bigint))
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(auth.jwt() -> 'amr') = 'array' THEN auth.jwt() -> 'amr' ELSE '[]'::jsonb END) m
  WHERE m ->> 'method' = 'totp';
$$;

/* The caller's role, or NULL unless every sign-in condition holds. */
CREATE FUNCTION admin_private.caller_role()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT t.role
  FROM public.team_members t
  WHERE t.user_id = auth.uid()
    AND t.status = 'active'
    AND auth.jwt() ->> 'aal' = 'aal2'
    -- A login from before the current authenticator was set up (a stolen phone, say) does not count.
    AND admin_private.last_code_at() >= t.authenticator_verified_at
    -- The token may outlive a login that was ended, or an authenticator that was reset.
    AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id::text = auth.jwt() ->> 'session_id' AND s.user_id = t.user_id)
    AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = t.user_id AND f.status = 'verified');
$$;

/* The one permission decision. NULL means allowed; otherwise a short code for why not. */
CREATE FUNCTION admin_private.denial(p_action text, p_target uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_role text := admin_private.caller_role();
  v_rule admin_private.permissions;
BEGIN
  IF v_role IS NULL THEN
    RETURN 'not_found';
  END IF;
  SELECT * INTO v_rule FROM admin_private.permissions WHERE action = p_action;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown admin action %', p_action;
  END IF;
  IF NOT v_role = ANY (v_rule.roles) THEN
    RETURN 'not_allowed';
  END IF;
  IF v_rule.protects_team AND p_target IS NOT NULL AND admin_private.is_team(p_target) THEN
    RETURN 'team_protected';
  END IF;
  IF v_rule.recent_code AND coalesce(admin_private.last_code_at() < now() - interval '5 minutes', true) THEN
    RETURN 'code_needed';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION admin_private.request_id()
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-request-id';
BEGIN
  IF v ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN
    RETURN v::uuid;
  END IF;
  RETURN gen_random_uuid();
END;
$$;

CREATE FUNCTION admin_private.write_log(
  p_action text, p_target uuid DEFAULT NULL, p_reason text DEFAULT NULL, p_details jsonb DEFAULT '{}'::jsonb,
  p_result text DEFAULT 'done', p_request_id uuid DEFAULT NULL, p_actor uuid DEFAULT NULL, p_target_username text DEFAULT NULL
)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.admin_log (actor_id, actor_username, actor_role, action, target_id, target_username, reason, details, result, request_id)
  SELECT a.id, admin_private.username_of(a.id), (SELECT role FROM public.team_members WHERE user_id = a.id),
         p_action, p_target, coalesce(admin_private.username_of(p_target), p_target_username), p_reason, coalesce(p_details, '{}'::jsonb), p_result,
         coalesce(p_request_id, admin_private.request_id())
  FROM (SELECT coalesce(p_actor, auth.uid()) AS id) a;
$$;

CREATE FUNCTION admin_private.message_for(p_code text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_code
    WHEN 'not_found' THEN 'Not found'
    WHEN 'not_allowed' THEN 'Your role cannot do this'
    WHEN 'team_protected' THEN 'This person is on the SINC team. An owner has to remove them from the team first.'
    WHEN 'code_needed' THEN 'Enter a new code from your authenticator app'
    WHEN 'slow_down' THEN 'Too many requests. Wait a minute and try again.'
    WHEN 'reason_needed' THEN 'Write a reason of 5 to 1000 characters'
    ELSE 'This could not be done'
  END;
$$;

CREATE FUNCTION admin_private.fail(p_code text, p_message text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('ok', false, 'code', p_code, 'message', coalesce(p_message, admin_private.message_for(p_code)));
$$;

/* For reads: raises unless the caller may do this. */
CREATE FUNCTION admin_private.require(p_action text, p_target uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_code text := admin_private.denial(p_action, p_target);
BEGIN
  IF v_code IS NOT NULL THEN
    RAISE EXCEPTION '%', admin_private.message_for(v_code) USING ERRCODE = '42501', HINT = v_code;
  END IF;
END;
$$;

/* For changes: NULL when allowed, otherwise the answer to return. A team member's attempt is logged. */
CREATE FUNCTION admin_private.refuse(p_action text, p_target uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_code text := admin_private.denial(p_action, p_target);
BEGIN
  IF v_code IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_code NOT IN ('not_found', 'code_needed') AND NOT admin_private.too_many('refused', 30, 3600) THEN
    PERFORM admin_private.write_log(p_action, p_target, NULL, jsonb_build_object('why', v_code), 'refused');
  END IF;
  RETURN admin_private.fail(v_code);
END;
$$;

CREATE FUNCTION admin_private.clean_reason(p_reason text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN char_length(btrim(p_reason)) BETWEEN 5 AND 1000 THEN btrim(p_reason) END;
$$;

-- 5. Rate limits (serverless instances share no memory, so the database counts) --------------------

CREATE TABLE admin_private.rate_limits (
  user_id uuid NOT NULL,
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL,
  PRIMARY KEY (user_id, bucket)
);

/* Counts this call; true once the caller is over the limit for the window. */
CREATE FUNCTION admin_private.too_many(p_bucket text, p_max integer, p_seconds integer)
RETURNS boolean LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO admin_private.rate_limits AS r (user_id, bucket, window_start, hits)
  VALUES (auth.uid(), p_bucket, now(), 1)
  ON CONFLICT (user_id, bucket) DO UPDATE SET
    hits = CASE WHEN r.window_start < now() - make_interval(secs => p_seconds) THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_seconds) THEN now() ELSE r.window_start END
  RETURNING hits > p_max;
$$;

CREATE FUNCTION admin_private.limit_reads(p_bucket text, p_max integer)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF admin_private.too_many(p_bucket, p_max, 60) THEN
    RAISE EXCEPTION '%', admin_private.message_for('slow_down') USING ERRCODE = '54000', HINT = 'slow_down';
  END IF;
END;
$$;

-- 6. SINC always keeps a working owner -------------------------------------------------------------

CREATE FUNCTION admin_private.is_last_owner(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE user_id = p_user_id AND role = 'owner' AND status = 'active')
    AND NOT EXISTS (
      SELECT 1 FROM public.team_members
      WHERE user_id <> p_user_id AND role = 'owner' AND status = 'active' AND authenticator_verified_at IS NOT NULL
    );
$$;

CREATE FUNCTION admin_private.keep_an_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.role = 'owner' AND OLD.status = 'active' AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active') THEN
    -- Two owners removing each other at the same moment must not both succeed.
    PERFORM pg_advisory_xact_lock(hashtext('sinc_admin_owners'));
    IF admin_private.is_last_owner(OLD.user_id) THEN
      RAISE EXCEPTION 'SINC needs at least one owner. Add another owner first.' USING ERRCODE = '23514', HINT = 'last_owner';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER team_members_keep_an_owner BEFORE UPDATE OR DELETE ON public.team_members
  FOR EACH ROW EXECUTE FUNCTION admin_private.keep_an_owner();

/* Asked by the delete-account function before it removes any file. */
CREATE FUNCTION public.account_deletion_blocked(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT admin_private.is_last_owner(p_user_id);
$$;

-- 7. Joining the team ------------------------------------------------------------------------------

/* What /admin should show the caller. Says 'none' to everyone who is not on the team. */
CREATE FUNCTION public.admin_session()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.team_members;
  v_has_factor boolean;
BEGIN
  SELECT * INTO t FROM public.team_members WHERE user_id = auth.uid() AND status <> 'revoked';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'none');
  END IF;
  IF t.authenticator_verified_at IS NULL AND t.setup_expires_at < now() THEN
    RETURN jsonb_build_object('state', 'expired');
  END IF;
  v_has_factor := EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = t.user_id AND f.status = 'verified');
  IF admin_private.caller_role() IS NOT NULL THEN
    RETURN jsonb_build_object(
      'state', 'ready', 'role', t.role, 'id', t.user_id, 'username', admin_private.username_of(t.user_id),
      'name', (SELECT name FROM public.profiles WHERE id = t.user_id),
      'avatar_url', (SELECT avatar_url FROM public.profiles WHERE id = t.user_id),
      'actions', (SELECT jsonb_agg(p.action ORDER BY p.action) FROM admin_private.permissions p WHERE t.role = ANY (p.roles))
    );
  END IF;
  RETURN jsonb_build_object('state', CASE WHEN v_has_factor THEN 'code' ELSE 'setup' END, 'role', t.role,
    'username', admin_private.username_of(t.user_id));
END;
$$;

/* Called after a code was accepted: takes the invitation, or finishes a new authenticator. */
CREATE FUNCTION public.admin_confirm_authenticator()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.team_members;
BEGIN
  SELECT * INTO t FROM public.team_members WHERE user_id = auth.uid() AND status <> 'revoked' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN admin_private.fail('not_found');
  END IF;
  IF t.status = 'active' AND t.authenticator_verified_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF t.setup_expires_at < now() THEN
    RETURN admin_private.fail('expired', 'This invitation has ended. Ask an owner for a new one.');
  END IF;
  IF auth.jwt() ->> 'aal' IS DISTINCT FROM 'aal2'
     OR coalesce(admin_private.last_code_at() < now() - interval '5 minutes', true)
     OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id::text = auth.jwt() ->> 'session_id' AND s.user_id = t.user_id)
     OR NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = t.user_id AND f.status = 'verified') THEN
    RETURN admin_private.fail('code_needed');
  END IF;
  UPDATE public.team_members
  SET status = 'active', accepted_at = coalesce(accepted_at, now()), authenticator_verified_at = admin_private.last_code_at(), setup_expires_at = NULL
  WHERE user_id = t.user_id;
  PERFORM admin_private.write_log(CASE WHEN t.status = 'invited' THEN 'accept_invitation' ELSE 'set_up_authenticator' END, t.user_id);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 8. Managing the team (owners) --------------------------------------------------------------------

CREATE FUNCTION public.admin_team()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
    ) ORDER BY array_position('{owner,moderator,support}'::text[], t.role), p.username), '[]'::jsonb)
    FROM public.team_members t LEFT JOIN public.profiles p ON p.id = t.user_id
    WHERE t.status <> 'revoked'
  );
END;
$$;

CREATE FUNCTION public.admin_invite(p_username text, p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid;
  v_no jsonb;
BEGIN
  v_no := admin_private.refuse('invite_member');
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF admin_private.too_many('invite', 20, 3600) THEN RETURN admin_private.fail('slow_down'); END IF;
  IF p_role IS NULL OR p_role NOT IN ('owner', 'moderator', 'support') THEN
    RETURN admin_private.fail('invalid', 'Choose owner, moderator or support');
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
  VALUES (v_user, 'team', format('You are invited to the SINC team as %s. On a computer, open /admin on the SINC website within 7 days and set up an authenticator app.', p_role), auth.uid());
  PERFORM admin_private.write_log('invite_member', v_user, NULL, jsonb_build_object('role', p_role));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE FUNCTION public.admin_change_role(p_user_id uuid, p_role text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_old text;
  v_reason text := admin_private.clean_reason(p_reason);
BEGIN
  v_no := admin_private.refuse('change_role', p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  IF p_role IS NULL OR p_role NOT IN ('owner', 'moderator', 'support') THEN
    RETURN admin_private.fail('invalid', 'Choose owner, moderator or support');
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
$$;

CREATE FUNCTION public.admin_remove_team_member(p_user_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_old text;
  v_reason text := admin_private.clean_reason(p_reason);
BEGIN
  v_no := admin_private.refuse('remove_team_member', p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sinc_admin_owners'));
  SELECT role INTO v_old FROM public.team_members WHERE user_id = p_user_id AND status <> 'revoked' FOR UPDATE;
  IF v_old IS NULL THEN RETURN admin_private.fail('invalid', 'This person is not on the team'); END IF;
  IF admin_private.is_last_owner(p_user_id) THEN
    PERFORM admin_private.write_log('remove_team_member', p_user_id, v_reason, '{"why":"last_owner"}', 'refused');
    RETURN admin_private.fail('last_owner', 'SINC needs at least one owner. Add another owner first.');
  END IF;
  -- Written first, so an owner who removes themselves is still named with their role.
  PERFORM admin_private.write_log('remove_team_member', p_user_id, v_reason, jsonb_build_object('role', v_old));
  UPDATE public.team_members SET status = 'revoked', revoked_at = now(), authenticator_verified_at = NULL WHERE user_id = p_user_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

/* Access ends here; the server then removes the authenticator itself. */
CREATE FUNCTION public.admin_reset_authenticator(p_user_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_op uuid;
  v_reason text := admin_private.clean_reason(p_reason);
BEGIN
  v_no := admin_private.refuse('reset_authenticator', p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  IF p_user_id = auth.uid() THEN
    RETURN admin_private.fail('invalid', 'Ask another owner to reset your authenticator');
  END IF;
  UPDATE public.team_members SET authenticator_verified_at = NULL, setup_expires_at = now() + interval '7 days'
  WHERE user_id = p_user_id AND status = 'active';
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This person is not on the team'); END IF;
  -- The person and every other owner hear about it, in case it was not them who asked.
  INSERT INTO public.member_notices (user_id, kind, message, created_by)
  SELECT t.user_id, 'team',
    CASE WHEN t.user_id = p_user_id
      THEN 'An owner reset your authenticator for the SINC team. Open /admin on the SINC website within 7 days to set up a new one. If you did not ask for this, tell an owner now.'
      ELSE format('@%s reset the SINC team authenticator of @%s. If this looks wrong, open Team in the admin area.', admin_private.username_of(auth.uid()), admin_private.username_of(p_user_id)) END,
    auth.uid()
  FROM public.team_members t
  WHERE t.user_id = p_user_id OR (t.role = 'owner' AND t.status = 'active' AND t.user_id <> auth.uid());
  v_op := admin_private.add_operation('reset_authenticator', 'reset_authenticator', p_user_id, v_reason);
  RETURN jsonb_build_object('ok', true, 'operations', jsonb_build_array(v_op));
END;
$$;

-- 9. Server operations -----------------------------------------------------------------------------

/* Creates the work and logs that it started, in the same transaction as the change it belongs to. */
CREATE FUNCTION admin_private.add_operation(p_kind text, p_action text, p_target uuid, p_reason text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_request uuid := admin_private.request_id();
BEGIN
  INSERT INTO public.admin_operations (kind, action, target_id, target_username, reason, details, created_by, request_id)
  VALUES (p_kind, p_action, p_target, admin_private.username_of(p_target), p_reason, p_details, auth.uid(), v_request)
  RETURNING id INTO v_id;
  PERFORM admin_private.write_log(p_kind, p_target, p_reason, jsonb_build_object('operation', v_id), 'started', v_request);
  RETURN v_id;
END;
$$;

/* The caller asks to run one. The answer holds no private data; the server reads that itself. */
CREATE FUNCTION public.admin_claim_operation(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.admin_operations;
  v_no jsonb;
BEGIN
  IF admin_private.caller_role() IS NULL THEN RETURN admin_private.fail('not_found'); END IF;
  SELECT * INTO o FROM public.admin_operations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN admin_private.fail('not_found'); END IF;
  -- A person whose authenticator is being reset is on the team, and so may the one being deleted have been.
  v_no := admin_private.refuse(o.action, o.target_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF o.status = 'done' THEN RETURN jsonb_build_object('ok', true, 'already_done', true); END IF;
  IF o.status = 'running' AND o.started_at > now() - interval '2 minutes' THEN
    RETURN admin_private.fail('running', 'This is already being done');
  END IF;
  UPDATE public.admin_operations SET status = 'running', attempts = attempts + 1, started_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'already_done', false);
END;
$$;

/* Server only: what to do. Kept from the caller because it can hold file paths. */
CREATE FUNCTION public.admin_operation_work(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('kind', kind, 'target_id', target_id, 'details', details)
  FROM public.admin_operations WHERE id = p_id AND status = 'running';
$$;

CREATE FUNCTION public.admin_finish_operation(p_id uuid, p_actor uuid, p_ok boolean, p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.admin_operations;
BEGIN
  UPDATE public.admin_operations SET status = CASE WHEN p_ok THEN 'done' ELSE 'failed' END, finished_at = now()
  WHERE id = p_id AND status = 'running' RETURNING * INTO o;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Operation % is not running', p_id;
  END IF;
  PERFORM admin_private.write_log(o.kind, o.target_id, o.reason,
    jsonb_strip_nulls(jsonb_build_object('operation', o.id, 'attempt', o.attempts, 'error', left(p_error, 200))),
    CASE WHEN p_ok THEN 'done' ELSE 'failed' END, o.request_id, p_actor, o.target_username);
END;
$$;

/* Unfinished work the caller's role may run again. */
CREATE FUNCTION public.admin_open_operations()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM admin_private.require('view_dashboard');
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'action', o.action, 'target_username', o.target_username, 'reason', o.reason,
      'status', o.status, 'attempts', o.attempts, 'created_at', o.created_at) ORDER BY o.created_at), '[]'::jsonb)
    FROM public.admin_operations o JOIN admin_private.permissions p ON p.action = o.action
    WHERE o.status <> 'done' AND admin_private.caller_role() = ANY (p.roles)
      AND (o.status = 'failed' OR o.created_at < now() - interval '2 minutes')
  );
END;
$$;

-- 10. Activity log ---------------------------------------------------------------------------------

/* Newest first, 50 at a time; owners see everything, others only their own. */
CREATE FUNCTION public.admin_activity(
  p_actor text DEFAULT NULL, p_action text DEFAULT NULL, p_member text DEFAULT NULL,
  p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL, p_result text DEFAULT NULL,
  p_before timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_all boolean;
BEGIN
  PERFORM admin_private.require('view_log');
  v_all := admin_private.denial('view_full_log') IS NULL;
  RETURN (
    SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM (
      SELECT l.id, l.created_at, l.actor_username, l.actor_role, l.action, l.target_id, l.target_username, l.reason, l.details, l.result
      FROM public.admin_log l
      WHERE (v_all OR l.actor_id = auth.uid())
        AND (p_actor IS NULL OR lower(l.actor_username) = lower(btrim(p_actor, ' @')))
        AND (p_member IS NULL OR lower(l.target_username) = lower(btrim(p_member, ' @')))
        AND (p_action IS NULL OR l.action = p_action)
        AND (p_result IS NULL OR l.result = p_result)
        AND (p_from IS NULL OR l.created_at >= p_from)
        AND (p_to IS NULL OR l.created_at < p_to)
        AND (p_before IS NULL OR (l.created_at, l.id) < (p_before, p_before_id))
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 50
    ) x
  );
END;
$$;

/* The caller's own notices that they have not confirmed yet, oldest first. */
CREATE FUNCTION public.my_notices()
RETURNS TABLE (id uuid, kind text, message text, content_type text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT n.id, n.kind, n.message, n.content_type, n.created_at
  FROM public.member_notices n
  WHERE n.user_id = auth.uid() AND n.read_at IS NULL
  ORDER BY n.created_at
  LIMIT 20;
$$;

CREATE FUNCTION public.confirm_notice(p_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.member_notices SET read_at = now() WHERE id = p_id AND user_id = auth.uid() AND read_at IS NULL;
$$;

-- 11. The first owner (run once, with the server key) ----------------------------------------------

CREATE FUNCTION public.admin_bootstrap_owner(p_username text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('sinc_admin_owners'));
  IF EXISTS (SELECT 1 FROM public.team_members WHERE role = 'owner' AND status <> 'revoked') THEN
    RAISE EXCEPTION 'SINC already has an owner. Owners are added in the admin area.' USING ERRCODE = '23505';
  END IF;
  SELECT id INTO v_user FROM public.profiles WHERE username = p_username;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'No SINC member has exactly that username' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.team_members (user_id, role, status, accepted_at) VALUES (v_user, 'owner', 'active', now())
  ON CONFLICT (user_id) DO UPDATE SET role = 'owner', status = 'active', accepted_at = now(), revoked_at = NULL,
    setup_expires_at = NULL, authenticator_verified_at = NULL;
  PERFORM admin_private.write_log('first_owner', v_user, 'Set up with the first-owner command', '{}', 'done', NULL, v_user);
  RETURN v_user;
END;
$$;

/* Lets the command stop before asking anything. */
CREATE FUNCTION public.admin_has_owner()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE role = 'owner' AND status <> 'revoked');
$$;

-- 12. Who may call what ----------------------------------------------------------------------------
-- New functions in public are callable by everyone by default here, so take that away first.

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA admin_private FROM PUBLIC, anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION
  public.is_suspended(uuid), public.account_deletion_blocked(uuid), public.admin_session(), public.admin_confirm_authenticator(), public.admin_team(),
  public.admin_invite(text, text), public.admin_change_role(uuid, text, text), public.admin_remove_team_member(uuid, text),
  public.admin_reset_authenticator(uuid, text), public.admin_claim_operation(uuid), public.admin_operation_work(uuid),
  public.admin_finish_operation(uuid, uuid, boolean, text), public.admin_open_operations(),
  public.admin_activity(text, text, text, timestamptz, timestamptz, text, timestamptz, uuid),
  public.admin_bootstrap_owner(text), public.admin_has_owner(), public.my_notices(), public.confirm_notice(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.admin_session(), public.admin_confirm_authenticator(), public.admin_team(), public.admin_invite(text, text),
  public.admin_change_role(uuid, text, text), public.admin_remove_team_member(uuid, text), public.admin_reset_authenticator(uuid, text),
  public.admin_claim_operation(uuid), public.admin_open_operations(),
  public.admin_activity(text, text, text, timestamptz, timestamptz, text, timestamptz, uuid), public.my_notices(), public.confirm_notice(uuid)
TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.is_suspended(uuid), public.account_deletion_blocked(uuid), public.admin_operation_work(uuid), public.admin_finish_operation(uuid, uuid, boolean, text),
  public.admin_bootstrap_owner(text), public.admin_has_owner()
TO service_role;
