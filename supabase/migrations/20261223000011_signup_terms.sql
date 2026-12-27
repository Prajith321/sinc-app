-- Migration: 20261223000011_signup_terms.sql
--
-- Records when a member confirmed they are 18 or older and agreed to the Terms and Privacy Policy.
--   * Email sign-up: the forms require the box, so handle_new_user() records the date.
--   * Continue with Google: the account is created without the form, so terms_required is set and
--     the website asks once; confirm_signup_terms() records the date.
-- Stored in user_private_details, which only its owner can read. Separate from
-- profiles.community_terms_accepted_at, which covers posting.
--
-- Additive only. Existing members keep terms_required = false and no date: they are not asked, and
-- are not recorded as having agreed.

ALTER TABLE public.user_private_details
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS terms_required boolean NOT NULL DEFAULT false;

-- Same as 20261211000001, plus the two terms columns.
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
  -- Sent by the sign-up forms once the 18+ and terms box is ticked. Google sign-in cannot send it.
  accepted_terms BOOLEAN := COALESCE(NEW.raw_user_meta_data->>'terms_accepted', '') = 'true';
BEGIN
  raw_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
    SPLIT_PART(NEW.email, '@', 1)
  );

  base_username := REGEXP_REPLACE(LOWER(SPLIT_PART(COALESCE(NEW.email, ''), '@', 1)), '[^a-z0-9_]', '', 'g');
  IF base_username IS NULL OR base_username = '' THEN
    base_username := 'user';
  END IF;
  base_username := LEFT(base_username, 24);

  LOOP
    candidate := base_username || '_' || SUBSTRING(REPLACE(NEW.id::text, '-', '') FROM 1 FOR suffix_len);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.username = candidate);
    suffix_len := suffix_len + 4;
    IF suffix_len > 32 THEN
      -- The full id is unique by construction; this cannot loop forever.
      candidate := base_username || '_' || REPLACE(NEW.id::text, '-', '');
      EXIT;
    END IF;
  END LOOP;

  INSERT INTO public.profiles (id, name, username, role)
  VALUES (NEW.id, raw_name, candidate, 'Member')
  ON CONFLICT (id) DO NOTHING;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'user_private_details'
  ) THEN
    INSERT INTO public.user_private_details (user_id, email, created_at, updated_at, terms_accepted_at, terms_required)
    VALUES (NEW.id, NEW.email, NOW(), NOW(), CASE WHEN accepted_terms THEN NOW() END, NOT accepted_terms)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

-- Runs as the caller, so the owner-only RLS policy applies. The date comes from the database.
CREATE OR REPLACE FUNCTION public.confirm_signup_terms()
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  UPDATE public.user_private_details
  SET terms_accepted_at = COALESCE(terms_accepted_at, now()), terms_required = false, updated_at = now()
  WHERE user_id = (SELECT auth.uid());
$$;
REVOKE ALL ON FUNCTION public.confirm_signup_terms() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.confirm_signup_terms() TO authenticated;
