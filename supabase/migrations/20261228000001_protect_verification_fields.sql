-- Members can update their own profile row, and that included the verified badge.
-- Only server-side code may set these two columns; everything else on the profile is unchanged.
-- current_user is the member's role for direct writes and the owner inside SECURITY DEFINER functions,
-- so this function must stay SECURITY INVOKER.
CREATE OR REPLACE FUNCTION public.profiles_protect_verification()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_verified OR NEW.verification_status <> 'none' THEN
      RAISE EXCEPTION 'You cannot change your verification' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.is_verified IS DISTINCT FROM OLD.is_verified
     OR NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
    RAISE EXCEPTION 'You cannot change your verification' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.profiles_protect_verification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_protect_verification ON public.profiles;
CREATE TRIGGER profiles_protect_verification
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_protect_verification();
