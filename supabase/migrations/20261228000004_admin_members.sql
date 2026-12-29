-- Admin area, part 3: member search, the member page, emails that support can send, and the overview.
-- Needs parts 1 and 2. Everything here is new; no existing table, row or policy changes.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- "Contains" search on username and name.
CREATE INDEX IF NOT EXISTS profiles_admin_search_idx ON public.profiles USING gin (lower(username) extensions.gin_trgm_ops, lower(name) extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS profiles_created_at_idx ON public.profiles (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS admin_operations_target_idx ON public.admin_operations (target_id, kind, created_at DESC);

/* Members whose username or name contains the words, or everyone, newest first; 30 at a time.
   A complete email address finds its account, for roles that may see emails. For anyone else it is
   ordinary text that matches nothing, so the answer does not tell whether an account exists. */
CREATE FUNCTION public.admin_members(p_search text DEFAULT NULL, p_before timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_search text := nullif(lower(btrim(p_search, ' @')), '');
  v_like text := '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_by_email uuid;
BEGIN
  PERFORM admin_private.require('search_members');
  PERFORM admin_private.limit_reads('search_members', 60);
  IF strpos(v_search, '@') > 0 AND admin_private.denial('view_email') IS NULL THEN
    SELECT u.id INTO v_by_email FROM auth.users u WHERE u.email = v_search AND NOT u.is_sso_user;
  END IF;
  RETURN (
    -- Found first and sorted afterwards. Otherwise a rare name means reading every member in date order.
    WITH found AS MATERIALIZED (
      SELECT p.id, p.created_at FROM public.profiles p WHERE v_search IS NOT NULL AND (lower(p.username) LIKE v_like OR lower(p.name) LIKE v_like)
      UNION SELECT p.id, p.created_at FROM public.profiles p WHERE p.id = v_by_email
    )
    SELECT coalesce(jsonb_agg(admin_private.person(x.id) || jsonb_build_object('created_at', x.created_at, 'suspended', public.is_suspended(x.id)) ORDER BY x.created_at DESC, x.id DESC), '[]'::jsonb)
    FROM (
      (SELECT p.id, p.created_at FROM public.profiles p
       WHERE v_search IS NULL AND (p_before IS NULL OR (p.created_at, p.id) < (p_before, p_before_id))
       ORDER BY p.created_at DESC, p.id DESC LIMIT 30)
      UNION ALL
      (SELECT f.id, f.created_at FROM found f
       WHERE p_before IS NULL OR (f.created_at, f.id) < (p_before, p_before_id)
       ORDER BY f.created_at DESC, f.id DESC LIMIT 30)
    ) x
  );
END;
$$;

/* One member. Never holds a date of birth, phone number, address or place, for any role.
   Support gets what it needs to answer the person; reports and earlier actions are for moderators and owners. */
CREATE FUNCTION public.admin_member(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
$$;

/* Sends the normal password reset or confirmation email to the address the account already has.
   The team member never sees the link, and nobody here can change the address. */
CREATE FUNCTION public.admin_send_email(p_user_id uuid, p_kind text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_reason text := admin_private.clean_reason(p_reason);
  u record;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('send_password_reset', 'send_confirmation') THEN RETURN admin_private.fail('invalid', 'Choose which email to send'); END IF;
  v_no := admin_private.refuse(p_kind, p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || p_user_id, 0));
  IF admin_private.done_before(p_kind) THEN RETURN jsonb_build_object('ok', true); END IF;
  SELECT email, email_confirmed_at INTO u FROM auth.users WHERE id = p_user_id;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This account no longer exists'); END IF;
  IF u.email IS NULL THEN RETURN admin_private.fail('invalid', 'This account has no email address'); END IF;
  IF p_kind = 'send_confirmation' AND u.email_confirmed_at IS NOT NULL THEN RETURN admin_private.fail('invalid', 'This email address is already confirmed'); END IF;
  IF p_kind = 'send_password_reset' AND u.email_confirmed_at IS NULL THEN RETURN admin_private.fail('invalid', 'The email address is not confirmed yet. Send the confirmation email instead.'); END IF;
  IF (SELECT count(*) FROM public.admin_operations o WHERE o.target_id = p_user_id AND o.kind = p_kind AND o.created_at > now() - interval '1 hour') >= 3
     OR admin_private.too_many('send_email', 30, 3600) THEN
    RETURN admin_private.fail('slow_down', 'This member got several of these emails in the last hour. Wait before sending another.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'operations', jsonb_build_array(admin_private.add_operation(p_kind, p_kind, p_user_id, v_reason)));
END;
$$;

/* The overview in one call. Report figures only for roles that work on reports. */
CREATE FUNCTION public.admin_dashboard()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_week timestamptz := now() - interval '7 days';
BEGIN
  PERFORM admin_private.require('view_dashboard');
  RETURN jsonb_build_object(
    'new_members', (SELECT count(*) FROM public.profiles WHERE created_at > v_week),
    'active_members', (SELECT count(*) FROM public.user_presence WHERE last_seen_at > v_week),
    'posts', (SELECT count(*) FROM public.posts WHERE created_at > v_week),
    'suspended', (SELECT count(*) FROM public.member_suspensions WHERE closed_at IS NULL AND (ends_at IS NULL OR ends_at > now())),
    'reports', CASE WHEN admin_private.denial('view_reports') IS NULL THEN (
      WITH items AS (
        SELECT r.target_type, r.target_id, min(r.created_at) AS at, bool_or(r.status = 'escalated') AS escalated
        FROM public.content_reports r WHERE r.status IN ('open', 'reviewing', 'escalated') GROUP BY r.target_type, r.target_id
      )
      SELECT jsonb_build_object(
        'waiting', count(*) FILTER (WHERE NOT escalated),
        'late', count(*) FILTER (WHERE NOT escalated AND at < now() - interval '24 hours'),
        'owner', count(*) FILTER (WHERE escalated),
        -- For the 24-hour line: the oldest ones are the ones that matter.
        'line', (SELECT coalesce(jsonb_agg(jsonb_build_object('target_type', l.target_type, 'target_id', l.target_id, 'at', l.at) ORDER BY l.at), '[]'::jsonb)
                 FROM (SELECT * FROM items WHERE NOT escalated ORDER BY at LIMIT 100) l))
      FROM items) END
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_members(text, timestamptz, uuid), public.admin_member(uuid), public.admin_send_email(uuid, text, text), public.admin_dashboard()
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_members(text, timestamptz, uuid), public.admin_member(uuid), public.admin_send_email(uuid, text, text), public.admin_dashboard()
TO authenticated;
