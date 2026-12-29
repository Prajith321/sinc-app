-- Only members of a hub write in its channels. Until now the website checked this and the database did not.
-- `profiles.domains` is the list both apps save when someone joins or leaves a hub.
-- Reading stays as it was: every signed-in member, without messages of people in a block.
ALTER POLICY domain_messages_insert ON public.domain_messages
  WITH CHECK ((SELECT auth.uid()) = user_id
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND domain_id = ANY (p.domains)));
