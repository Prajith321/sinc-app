-- ============================================================================
-- SINC — Private post-media storage bucket & post-visibility RLS
-- ============================================================================
-- Makes the `post-media` bucket private and restricts object reads to
-- authenticated users who are authorized to view the associated post via
-- public.can_view_post(auth.uid(), post_id) (or the post author).
-- Existing media paths (`posts/<user_id>/<post_id>/<file>`) remain valid.

UPDATE storage.buckets
SET public = false
WHERE id = 'post-media';

-- Object names are `posts/<author_id>/<post_id>/<file>`.
CREATE OR REPLACE FUNCTION public.can_view_post_media(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.posts p
    WHERE p.id::text = split_part(p_name, '/', 3)
      AND p.user_id::text = split_part(p_name, '/', 2)
      AND public.can_view_post((SELECT auth.uid()), p.id)
  );
$$;

REVOKE EXECUTE ON FUNCTION public.can_view_post_media(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_post_media(text) TO authenticated;

DROP POLICY IF EXISTS post_media_select_all ON storage.objects;
DROP POLICY IF EXISTS post_media_select_owner ON storage.objects;
DROP POLICY IF EXISTS post_media_select_visibility ON storage.objects;

CREATE POLICY post_media_select_visibility ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'post-media'
    AND (
      (SELECT auth.uid())::text = (storage.foldername(name))[2]
      OR public.can_view_post_media(name)
    )
  );
