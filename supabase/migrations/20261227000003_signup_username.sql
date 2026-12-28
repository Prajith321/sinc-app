-- Migration: 20261227000003_signup_username.sql
--
-- Lets a new member choose a username, and gives the website and the mobile app one check for it.
--   * username_available(): true when a name follows the rules and nobody else has it. Works before
--     sign-in, and also counts members hidden from the caller (blocked). Returns yes or no only.
--   * suggest_username(): a free username made from a full name.
--   * handle_new_user(): uses the username and birth date sent by the sign-up form. The mobile app and
--     Google send neither and keep the generated username.
--   * A name can be used once, whatever its capitals.
--
-- Additive only. No existing username changes.

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_key ON public.profiles (lower(username));

-- SECURITY DEFINER: profiles cannot be read before sign-in, and must stay that way.
CREATE OR REPLACE FUNCTION public.username_available(p_username text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(p_username ~ '^[a-z0-9_]{3,30}$', false)
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE lower(p.username) = p_username AND p.id IS DISTINCT FROM (SELECT auth.uid())
    );
$$;
REVOKE ALL ON FUNCTION public.username_available(text) FROM public;
GRANT EXECUTE ON FUNCTION public.username_available(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.suggest_username(p_name text)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  base text := left(regexp_replace(lower(normalize(left(COALESCE(p_name, ''), 200), NFKD)), '[^a-z0-9]', '', 'g'), 24);
  candidate text;
BEGIN
  IF length(base) < 3 THEN
    base := rtrim('member_' || base, '_');
  END IF;
  candidate := base;
  FOR n IN 2..10 LOOP
    IF public.username_available(candidate) THEN
      RETURN candidate;
    END IF;
    candidate := base || n;
  END LOOP;
  -- A common name: six digits instead of counting through everyone who has it.
  LOOP
    candidate := base || lpad(floor(random() * 1000000)::int::text, 6, '0');
    EXIT WHEN public.username_available(candidate);
  END LOOP;
  RETURN candidate;
END;
$$;
REVOKE ALL ON FUNCTION public.suggest_username(text) FROM public;
GRANT EXECUTE ON FUNCTION public.suggest_username(text) TO anon, authenticated;

-- Same as 20261223000011, plus the chosen username and the birth date.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  raw_name TEXT;
  base_username TEXT;
  candidate TEXT;
  suffix_len INT := 4;
  chosen_username TEXT := NEW.raw_user_meta_data->>'username';
  birth_date DATE := NULLIF(NEW.raw_user_meta_data->>'date_of_birth', '')::date;
  -- Sent by the sign-up forms once the 18+ and terms box is ticked. Google sign-in cannot send it.
  accepted_terms BOOLEAN := COALESCE(NEW.raw_user_meta_data->>'terms_accepted', '') = 'true';
BEGIN
  -- One day of slack: it may already be the member's birthday where they are.
  IF birth_date > (current_date + 1 - interval '18 years') OR birth_date < '1900-01-01' THEN
    RAISE EXCEPTION 'Members must be 18 or older' USING ERRCODE = 'check_violation';
  END IF;

  raw_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
    SPLIT_PART(NEW.email, '@', 1)
  );

  IF chosen_username ~ '^[a-z0-9_]{3,30}$' THEN
    -- If someone took it a moment ago the unique index refuses the sign-up, and the form asks for another.
    candidate := chosen_username;
  ELSE
    base_username := REGEXP_REPLACE(LOWER(SPLIT_PART(COALESCE(NEW.email, ''), '@', 1)), '[^a-z0-9_]', '', 'g');
    IF base_username IS NULL OR base_username = '' THEN
      base_username := 'user';
    END IF;
    base_username := LEFT(base_username, 24);

    LOOP
      candidate := base_username || '_' || SUBSTRING(REPLACE(NEW.id::text, '-', '') FROM 1 FOR suffix_len);
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.username) = candidate);
      suffix_len := suffix_len + 4;
      IF suffix_len > 32 THEN
        -- The full id is unique by construction; this cannot loop forever.
        candidate := base_username || '_' || REPLACE(NEW.id::text, '-', '');
        EXIT;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.profiles (id, name, username, role)
  VALUES (NEW.id, raw_name, candidate, 'Member')
  ON CONFLICT (id) DO NOTHING;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'user_private_details'
  ) THEN
    INSERT INTO public.user_private_details (user_id, email, created_at, updated_at, terms_accepted_at, terms_required, date_of_birth)
    VALUES (NEW.id, NEW.email, NOW(), NOW(), CASE WHEN accepted_terms THEN NOW() END, NOT accepted_terms, birth_date)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;
