-- Indexes for the columns the website and the app filter and sort by.
-- Only adds indexes: no table, row or policy changes. Safe to run again.

-- Notifications: the list, the unread badge, and duplicate checks or removal by sender
CREATE INDEX IF NOT EXISTS notifications_recipient_created_idx ON public.notifications (recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON public.notifications (recipient_id) WHERE is_read = false;
CREATE INDEX IF NOT EXISTS notifications_actor_recipient_idx ON public.notifications (actor_id, recipient_id);

-- Posts by one member, and by topic, newest first
CREATE INDEX IF NOT EXISTS posts_user_created_idx ON public.posts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS posts_domain_created_idx ON public.posts (domain, created_at DESC);

-- What belongs to a post, and a member's saved posts
CREATE INDEX IF NOT EXISTS post_comments_post_created_idx ON public.post_comments (post_id, created_at);
CREATE INDEX IF NOT EXISTS post_likes_post_created_idx ON public.post_likes (post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS post_saves_user_created_idx ON public.post_saves (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS post_shares_post_created_idx ON public.post_shares (post_id, created_at DESC);

-- Follow requests on the notifications page
CREATE INDEX IF NOT EXISTS follow_requests_following_updated_idx ON public.follow_requests (following_user_id, updated_at DESC);

-- Stories and who has seen them
CREATE INDEX IF NOT EXISTS updates_user_created_idx ON public.updates (user_id, created_at);
CREATE INDEX IF NOT EXISTS update_views_viewer_idx ON public.update_views (viewer_id);
CREATE INDEX IF NOT EXISTS update_views_update_viewed_idx ON public.update_views (update_id, viewed_at DESC);

-- People search (ILIKE '%text%') has no index here on purpose: the policy that hides blocked members has to
-- run before the text match, so Postgres never uses a trigram index for a member's own search.

-- Links between tables, checked whenever the row they point at is deleted
CREATE INDEX IF NOT EXISTS conversations_last_message_idx ON public.conversations (last_message_id);
CREATE INDEX IF NOT EXISTS domain_messages_user_idx ON public.domain_messages (user_id);
