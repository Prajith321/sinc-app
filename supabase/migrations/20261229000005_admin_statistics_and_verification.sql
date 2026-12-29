-- Admin area: figures over time for the overview, and the verified badge.

-- ── Figures ─────────────────────────────────────────────────────────────────

/* How many of these dates fall in today, the last 7 and the last 30 days, each with the period before it. */
CREATE FUNCTION admin_private.compare(p_table regclass, p_today timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  EXECUTE format('SELECT jsonb_build_object(
      ''today'', count(*) FILTER (WHERE created_at >= $1),
      ''yesterday'', count(*) FILTER (WHERE created_at >= $1 - interval ''1 day'' AND created_at < $1),
      ''week'', count(*) FILTER (WHERE created_at > now() - interval ''7 days''),
      ''week_before'', count(*) FILTER (WHERE created_at > now() - interval ''14 days'' AND created_at <= now() - interval ''7 days''),
      ''month'', count(*) FILTER (WHERE created_at > now() - interval ''30 days''),
      ''month_before'', count(*) FILTER (WHERE created_at <= now() - interval ''30 days''))
    FROM %s WHERE created_at > now() - interval ''60 days''', p_table) INTO v USING p_today;
  RETURN v;
END;
$$;

/* New members and posts for each of the last p_count days, weeks or months, empty ones included. */
CREATE FUNCTION admin_private.over_time(p_unit text, p_count integer, p_zone text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH steps AS (
    SELECT s AS step FROM generate_series(
      date_trunc(p_unit, now() AT TIME ZONE p_zone) - (p_count - 1) * ('1 ' || p_unit)::interval,
      date_trunc(p_unit, now() AT TIME ZONE p_zone), ('1 ' || p_unit)::interval) s
  ), start AS (SELECT min(step) AT TIME ZONE p_zone AS at FROM steps),
  m AS (SELECT date_trunc(p_unit, created_at AT TIME ZONE p_zone) AS step, count(*) AS n FROM public.profiles WHERE created_at >= (SELECT at FROM start) GROUP BY 1),
  p AS (SELECT date_trunc(p_unit, created_at AT TIME ZONE p_zone) AS step, count(*) AS n FROM public.posts WHERE created_at >= (SELECT at FROM start) GROUP BY 1)
  SELECT jsonb_agg(jsonb_build_object('from', to_char(s.step, 'YYYY-MM-DD'), 'members', coalesce(m.n, 0), 'posts', coalesce(p.n, 0)) ORDER BY s.step)
  FROM steps s LEFT JOIN m USING (step) LEFT JOIN p USING (step);
$$;

/* The overview in one call. Only counts: no names, no content. Days start at midnight in the time zone of whoever looks.
   The first five keys are the ones the earlier page reads, so it keeps working until the new one is live. */
DROP FUNCTION public.admin_dashboard();
CREATE FUNCTION public.admin_dashboard(p_zone text DEFAULT 'UTC')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_zone text := coalesce(p_zone, 'UTC');
  v_today timestamptz;
  v_week timestamptz := now() - interval '7 days';
BEGIN
  PERFORM admin_private.require('view_dashboard');
  BEGIN
    PERFORM now() AT TIME ZONE v_zone;
  EXCEPTION WHEN invalid_parameter_value THEN
    v_zone := 'UTC'; -- a time zone this database does not know
  END;
  v_today := date_trunc('day', now() AT TIME ZONE v_zone) AT TIME ZONE v_zone;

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
      FROM items) END,
    'totals', jsonb_build_object(
      'members', (SELECT count(*) FROM public.profiles),
      'verified', (SELECT count(*) FROM public.profiles WHERE is_verified),
      'posts', (SELECT count(*) FROM public.posts),
      'comments', (SELECT count(*) FROM public.post_comments),
      'likes', (SELECT count(*) FROM public.post_likes),
      'messages', (SELECT count(*) FROM public.messages WHERE kind <> 'system') + (SELECT count(*) FROM public.domain_messages),
      'stories', (SELECT count(*) FROM public.updates WHERE expires_at > now())),
    'joined', admin_private.compare('public.profiles', v_today),
    'posted', admin_private.compare('public.posts', v_today),
    'seen', (SELECT jsonb_build_object('today', count(*) FILTER (WHERE last_seen_at >= v_today), 'week', count(*) FILTER (WHERE last_seen_at > v_week), 'month', count(*))
             FROM public.user_presence WHERE last_seen_at > now() - interval '30 days'),
    'over_time', jsonb_build_object('day', admin_private.over_time('day', 30, v_zone), 'week', admin_private.over_time('week', 12, v_zone), 'month', admin_private.over_time('month', 12, v_zone)),
    'hubs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.domain, 'posts', h.n) ORDER BY h.n DESC, h.domain), '[]'::jsonb)
             FROM (SELECT domain, count(*) AS n FROM public.posts WHERE domain IS NOT NULL AND created_at > now() - interval '30 days' GROUP BY domain ORDER BY n DESC, domain LIMIT 6) h),
    'verification', CASE WHEN admin_private.denial('decide_verification') IS NULL THEN jsonb_build_object(
      'waiting', (SELECT count(*) FROM public.verification_requests WHERE status = 'pending'),
      'oldest', (SELECT coalesce(jsonb_agg(jsonb_build_object('person', admin_private.person(q.user_id), 'at', q.created_at) ORDER BY q.created_at), '[]'::jsonb)
                 FROM (SELECT user_id, created_at FROM public.verification_requests WHERE status = 'pending' ORDER BY created_at LIMIT 10) q)) END
  );
END;
$$;

-- ── The verified badge ──────────────────────────────────────────────────────

INSERT INTO admin_private.permissions (action, roles) VALUES ('decide_verification', '{owner,moderator}');

/* Gives the badge, or takes it away or declines the request. Either way it answers a waiting request. */
CREATE FUNCTION public.admin_set_verified(p_user_id uuid, p_verified boolean, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_no jsonb;
  v_reason text := admin_private.clean_reason(p_reason);
  v_has boolean;
  v_asked boolean;
  v_action text;
BEGIN
  v_no := admin_private.refuse('decide_verification', p_user_id);
  IF v_no IS NOT NULL THEN RETURN v_no; END IF;
  IF p_user_id = auth.uid() THEN RETURN admin_private.fail('not_allowed', 'Someone else on the team has to decide about your own badge'); END IF;
  IF p_verified IS NULL THEN RETURN admin_private.fail('invalid', 'Choose what to do'); END IF;
  IF v_reason IS NULL THEN RETURN admin_private.fail('reason_needed'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sinc_member:' || p_user_id, 0));
  SELECT is_verified INTO v_has FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN admin_private.fail('invalid', 'This account no longer exists'); END IF;
  v_asked := EXISTS (SELECT 1 FROM public.verification_requests WHERE user_id = p_user_id AND status = 'pending');
  v_action := CASE WHEN p_verified THEN 'verify_member' WHEN v_has THEN 'remove_verification' ELSE 'decline_verification' END;
  IF admin_private.done_before('verify_member') OR admin_private.done_before('remove_verification') OR admin_private.done_before('decline_verification') THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF p_verified AND v_has THEN RETURN admin_private.fail('invalid', 'This member already has the badge'); END IF;
  IF NOT p_verified AND NOT v_has AND NOT v_asked THEN RETURN admin_private.fail('invalid', 'This member has no badge and did not ask for one'); END IF;

  UPDATE public.profiles SET is_verified = p_verified, verification_status = CASE WHEN p_verified THEN 'verified' ELSE 'none' END WHERE id = p_user_id;
  UPDATE public.verification_requests SET status = CASE WHEN p_verified THEN 'approved' ELSE 'rejected' END, updated_at = now() WHERE user_id = p_user_id AND status = 'pending';
  INSERT INTO public.member_notices (user_id, kind, message, created_by)
  VALUES (p_user_id, 'team', CASE v_action
    WHEN 'verify_member' THEN 'Your profile is verified. The badge is now next to your name.'
    WHEN 'remove_verification' THEN 'Your verified badge was removed. ' || v_reason
    ELSE 'Your request for the verified badge was declined. ' || v_reason END, auth.uid());
  PERFORM admin_private.write_log(v_action, p_user_id, v_reason);
  RETURN jsonb_build_object('ok', true);
END;
$$;

/* The member page also says whether a request for the badge is waiting. */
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
    'verification_requested_at', (SELECT v.created_at FROM public.verification_requests v WHERE v.user_id = p.id AND v.status = 'pending'),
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

REVOKE EXECUTE ON FUNCTION admin_private.compare(regclass, timestamptz), admin_private.over_time(text, integer, text),
  public.admin_dashboard(text), public.admin_set_verified(uuid, boolean, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_dashboard(text), public.admin_set_verified(uuid, boolean, text) TO authenticated;
