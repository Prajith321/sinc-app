import { batchLoader, POST_MEDIA_BUCKET } from '@sinc/shared';
import { supabase, isSupabaseConfigured } from './supabase';
import { getCategoryMatchValues } from '../data/mockData';

const listeners = new Set<() => void>();
const notifyListeners = () => {
  listeners.forEach((fn) => fn());
};

export const subscribeToPostState = (fn: () => void): (() => boolean) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export interface PostMediaItem {
  id?: string;
  post_id?: string;
  media_type: string;
  media_url: string;
  display_order?: number;
  layout_type?: string;
}

export interface FormattedPost {
  id: string;
  user_id: string;
  author_id: string;
  author: string;
  username: string;
  role: string;
  avatar_url: string | null;
  avatarUrl: string | null;
  domain: string;
  domain_id: string;
  title: string;
  content: string;
  post_type: string;
  mediaType: string;
  media_type: string;
  media: PostMediaItem[];
  layout: string;
  link_url: string | null;
  mediaUrl: string | null;
  media_url: string | null;
  image_url: string | null;
  video_url: string | null;
  code_snippet: string | null;
  code_language: string | null;
  is_private?: boolean;
  created_at: string;
  [key: string]: any;
};

// ============================================================
// FORMAT POST ROW (SUPPORTS BOTH NEW POST_MEDIA & LEGACY POSTS)
// ============================================================
export const formatPostRow = (p: any, mediaRows: any[] = []): FormattedPost => {
  const userId = p.user_id || p.author_id;
  const userProf = p.profiles || p.profile || {};

  // Build normalized media items list
  let postMedia: PostMediaItem[] = [];
  if (Array.isArray(mediaRows) && mediaRows.length > 0) {
    postMedia = [...mediaRows].sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
  } else if (p.post_media && Array.isArray(p.post_media) && p.post_media.length > 0) {
    postMedia = [...p.post_media].sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
  } else if (p.video_url) {
    postMedia = [{ id: 'legacy-video', media_type: 'video', media_url: p.video_url, display_order: 0, layout_type: 'single' }];
  } else if (p.image_url) {
    let parsed: any = null;
    if (typeof p.image_url === 'string' && p.image_url.trim().startsWith('[')) {
      try {
        parsed = JSON.parse(p.image_url);
      } catch (e) {}
    }
    if (Array.isArray(parsed) && parsed.length > 0) {
      postMedia = [...parsed].sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
    } else {
      postMedia = [{ id: 'legacy-image', media_type: 'image', media_url: p.image_url, display_order: 0, layout_type: 'single' }];
    }
  }

  const effectiveLayout =
    postMedia.find((m) => m.layout_type)?.layout_type ||
    postMedia[0]?.layout_type ||
    (postMedia.length > 1 ? 'collage' : 'single');
  const hasVideo = postMedia.some((m) => m.media_type === 'video') || !!p.video_url;
  const hasImage = postMedia.some((m) => m.media_type === 'image') || !!p.image_url;
  const computedPostType = p.post_type || (hasVideo ? 'video' : hasImage ? 'image' : 'text');

  return {
    id: p.id,
    user_id: userId,
    author_id: userId,
    author: userProf.name || p.author || 'User',
    username: userProf.username || p.username || 'user',
    role: userProf.role || p.role || 'Member',
    avatar_url: userProf.avatar_url || p.avatar_url || p.avatarUrl || null,
    avatarUrl: userProf.avatar_url || p.avatar_url || p.avatarUrl || null,
    domain: p.domain || p.domain_id || '',
    domain_id: p.domain || p.domain_id || '',
    title: p.title || '',
    content: p.content || '',
    post_type: computedPostType,
    mediaType: computedPostType,
    media_type: computedPostType,
    media: postMedia,
    layout: effectiveLayout,
    mediaUrl: postMedia[0]?.media_url || p.image_url || p.video_url || null,
    media_url: postMedia[0]?.media_url || p.image_url || p.video_url || null,
    image_url: p.image_url || (postMedia.find((m) => m.media_type === 'image')?.media_url || null),
    video_url: p.video_url || (postMedia.find((m) => m.media_type === 'video')?.media_url || null),
    link_url: p.link_url || null,
    code_snippet: p.code_snippet || null,
    code_language: p.code_language || null,
    is_private: Boolean(p.is_private),
    created_at: p.created_at
  };
};

// Helper to attach and format media items for posts (using normalized stored media payloads)
const attachPostMedia = async (postsList: any[]): Promise<FormattedPost[]> => {
  if (!postsList || postsList.length === 0) return [];
  return postsList.map((p) => formatPostRow(p));
};

/**
 * Uploads one picture or video and returns its path, which is what the post keeps. The bucket is private;
 * usePostMediaUrls turns the path into an address for those who may see the post.
 */
async function uploadPostMediaFile(file: File, userId: string, postId: string): Promise<string> {
  const ext = file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase() ?? (file.type.startsWith('video') ? 'mp4' : 'jpg');
  const path = `posts/${userId}/${postId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(POST_MEDIA_BUCKET).upload(path, file, { cacheControl: '3600' });
  if (error) {
    console.error('[PostService] Storage upload error:', error);
    throw new Error(`"${file.name}" could not be uploaded, so nothing was posted. ${/mime|type/i.test(error.message) ? 'Use a JPEG, PNG, WebP or GIF picture, or an MP4, MOV or WebM video.' : 'Check your connection and try again.'}`);
  }
  return path;
}

export interface CreatePostMediaItem {
  file: File;
  type: 'image' | 'video';
}

export interface CreatePostParams {
  authorId?: string;
  domain?: string;
  content?: string;
  title?: string;
  /** A picture that already has an address, such as a project's. */
  imageUrl?: string | null;
  linkUrl?: string | null;
  mediaItems?: CreatePostMediaItem[];
  layout?: string;
  codeSnippet?: string | null;
  codeLanguage?: string | null;
  is_private?: boolean;
  onProgress?: ((pct: number, msg: string) => void) | null;
}

// ==========================================
// 1. CREATE POST (1-5 IMAGES, A VIDEO, A LINK OR CODE)
// ==========================================
/** Uploads first and then writes the whole post at once, so a failed upload never leaves half a post behind. */
export const createPost = async ({
  domain,
  content,
  title = '',
  imageUrl = null,
  linkUrl = null,
  mediaItems = [],
  layout = 'single',
  codeSnippet = null,
  codeLanguage = null,
  is_private = false,
  onProgress = null
}: CreatePostParams): Promise<FormattedPost> => {
  // The title has no column of its own; it is the first line.
  const heading = title.trim();
  const body = (content || '').trim();
  const text = heading && !body.startsWith(heading) ? [heading, body].filter(Boolean).join('\n\n') : body;
  const link = linkUrl?.trim() || null;
  const code = codeSnippet?.trim() ? codeSnippet : null;

  if (!text && !mediaItems.length && !imageUrl && !link && !code) {
    throw new Error('Post content cannot be empty.');
  }
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    throw new Error('The link must start with http:// or https://.');
  }

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) console.error('[PostService] Auth getUser error:', authError);
  if (!user) throw new Error('Please log in before creating a post.');

  const id = crypto.randomUUID();
  const media: PostMediaItem[] = [];
  const removeUploads = async () => {
    if (!media.length) return;
    const { error } = await supabase.storage.from(POST_MEDIA_BUCKET).remove(media.map((m) => m.media_url));
    if (error) console.warn('[PostService] Files of an unpublished post were left in storage:', error.message);
  };

  try {
    for (const [i, item] of mediaItems.entries()) {
      onProgress?.(Math.round((i / mediaItems.length) * 90) + 10, `Uploading ${item.type === 'video' ? 'video' : `image ${i + 1} of ${mediaItems.length}`}...`);
      media.push({
        media_type: item.type,
        media_url: await uploadPostMediaFile(item.file, user.id, id),
        display_order: i,
        layout_type: layout
      });
    }
    if (media.length) onProgress?.(100, 'Finishing up...');

    const video = media.find((m) => m.media_type === 'video');
    const image = media.length > 1 ? JSON.stringify(media) : media[0]?.media_type === 'image' ? media[0].media_url : imageUrl;
    const { data: newPost, error } = await supabase
      .from('posts')
      .insert({
        id,
        user_id: user.id,
        content: text,
        image_url: image,
        video_url: video?.media_url ?? null,
        link_url: link,
        code_snippet: code,
        code_language: code ? codeLanguage : null,
        domain: (domain || 'tech').toLowerCase(),
        post_type: video ? 'video' : image ? 'image' : link ? 'link' : code ? 'code' : 'text',
        is_private
      })
      .select('*, profiles:user_id(id, name, username, role, avatar_url)')
      .single();
    if (error) {
      console.error('[PostService] Supabase INSERT failed:', error);
      throw new Error(error.message);
    }
    notifyListeners();
    return formatPostRow(newPost);
  } catch (err) {
    await removeUploads();
    throw err;
  }
};

// ==========================================
// 2. GET ALL POSTS FROM PUBLIC.POSTS
// ==========================================
export const getPosts = async (page: number = 0, limit: number = 15): Promise<FormattedPost[]> => {
  if (!isSupabaseConfigured) return [];

  try {
    let query = supabase
      .from('posts')
      .select('*, profiles:user_id(id, name, username, role, avatar_url)')
      .order('created_at', { ascending: false });

    if (typeof page === 'number' && typeof limit === 'number' && limit > 0) {
      const from = page * limit;
      const to = from + limit - 1;
      query = query.range(from, to);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[PostService] getPosts error:', error);
      throw error;
    }

    if (data) {
      return await attachPostMedia(data);
    }
  } catch (e) {
    console.error('[PostService] getPosts exception:', e);
  }

  return [];
};

// ==========================================
// 3. GET POSTS BY AUTHOR FROM PUBLIC.POSTS
// ==========================================
export const getPostsByAuthor = async (authorId: string): Promise<FormattedPost[]> => {
  if (!authorId || !isSupabaseConfigured) return [];

  try {
    const { data, error } = await supabase
      .from('posts')
      .select('*, profiles:user_id(id, name, username, role, avatar_url)')
      .eq('user_id', authorId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[PostService] getPostsByAuthor error:', error);
      throw error;
    }

    if (data) {
      return await attachPostMedia(data);
    }
  } catch (e) {
    console.error('[PostService] getPostsByAuthor exception:', e);
  }

  return [];
};

// ==========================================
// 4. GET POSTS BY DOMAIN FROM PUBLIC.POSTS
// ==========================================
export const getPostsByDomain = async (
  domain: string,
  page: number = 0,
  limit: number = 15
): Promise<FormattedPost[]> => {
  if (!domain || domain === 'explore' || domain === 'all') {
    return getPosts(page, limit);
  }

  const matchValues = getCategoryMatchValues(domain);
  const targets = matchValues.length > 0 ? matchValues : [domain.toLowerCase()];

  if (!isSupabaseConfigured) return [];

  try {
    let query = supabase
      .from('posts')
      .select('*, profiles:user_id(id, name, username, role, avatar_url)')
      .in('domain', targets)
      .order('created_at', { ascending: false });

    if (typeof page === 'number' && typeof limit === 'number' && limit > 0) {
      const from = page * limit;
      const to = from + limit - 1;
      query = query.range(from, to);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[PostService] getPostsByDomain error:', error);
      throw error;
    }

    if (data) {
      return await attachPostMedia(data);
    }
  } catch (e) {
    console.error('[PostService] getPostsByDomain exception:', e);
  }

  return [];
};

// ==========================================
// 5. REALTIME SUBSCRIPTION FOR PUBLIC.POSTS
// ==========================================
export const subscribeToPosts = (
  onNewPost?: (post: FormattedPost) => void,
  onDeletePost?: (id: string) => void
): () => void => {
  if (!isSupabaseConfigured) return () => {};

  try {
    const channel = supabase
      .channel('public_posts_realtime')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'posts'
        },
        async (payload) => {
          if (payload.new && onNewPost) {
            let authorInfo = { name: 'User', role: 'Member', avatar_url: null };
            try {
              const { data: prof } = await supabase
                .from('profiles')
                .select('id, name, username, role, avatar_url')
                .eq('id', (payload.new as any).user_id)
                .single();

              if (prof) authorInfo = prof;
            } catch (e) {}

            const [formatted] = await attachPostMedia([{ ...payload.new, profiles: authorInfo }]);
            onNewPost(formatted);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'posts'
        },
        (payload) => {
          if ((payload.old as any)?.id && onDeletePost) {
            onDeletePost((payload.old as any).id);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  } catch (e) {
    console.warn('[PostService] subscribeToPosts error:', e);
  }

  return () => {};
};

// ==========================================
// 6. GET POST BY ID FROM PUBLIC.POSTS
// ==========================================
export const getPostById = async (postId: string): Promise<FormattedPost | null> => {
  if (!postId || !isSupabaseConfigured) return null;

  try {
    const { data, error } = await supabase
      .from('posts')
      .select('*, profiles:user_id(id, name, username, role, avatar_url)')
      .eq('id', postId)
      .maybeSingle();

    if (error) {
      console.error('[PostService] getPostById error:', error);
      return null;
    }

    if (data) {
      const [formatted] = await attachPostMedia([data]);
      return formatted;
    }
  } catch (e) {
    console.error('[PostService] getPostById exception:', e);
  }

  return null;
};

/** For posts shared in a chat: all those on screen are read in one request. */
export const getSharedPost = batchLoader<FormattedPost>(async (ids) => {
  const { data, error } = await supabase
    .from('posts')
    .select('*, profiles:user_id(id, name, username, role, avatar_url)')
    .in('id', ids);
  if (error) throw error;
  return new Map((data || []).map((p: any) => [p.id, formatPostRow(p)]));
});

// ==========================================
// 7. DELETE POST FROM PUBLIC.POSTS (OWNER ONLY)
// ==========================================
export const deletePost = async (
  postId: string,
  userId?: string
): Promise<{ success: boolean; postId: string }> => {
  if (!postId) {
    throw new Error('Post ID is required for deletion.');
  }

  // Ensure authenticated user
  const { data: { user: authUser } } = await supabase.auth.getUser();
  const effectiveUserId = userId || authUser?.id;

  if (!effectiveUserId) {
    throw new Error('You must be signed in to delete a post.');
  }

  // 1. Verify ownership before attempting deletion
  const { data: post, error: fetchError } = await supabase
    .from('posts')
    .select('id, user_id')
    .eq('id', postId)
    .single();

  if (fetchError) {
    console.error('[PostService] Error fetching post before deletion:', fetchError);
    throw new Error('Post could not be found or has already been deleted.');
  }

  const postOwnerId = post.user_id;
  if (postOwnerId !== effectiveUserId && (!authUser || postOwnerId !== authUser.id)) {
    throw new Error('You can only delete your own posts.');
  }

  // 2. Perform DB deletion using the real post UUID
  const { error: deleteError } = await supabase
    .from('posts')
    .delete()
    .eq('id', postId);

  if (deleteError) {
    console.error('[PostService] Supabase delete error:', deleteError);
    throw deleteError;
  }

  // 3. Clean up uploaded storage files belonging strictly to this post
  try {
    const storageFolder = `posts/${postOwnerId}/${postId}`;
    const clientToUse = supabase;
    const { data: files } = await clientToUse.storage
      .from('post-media')
      .list(storageFolder);

    if (files && Array.isArray(files) && files.length > 0) {
      const filePathsToRemove = files
        .filter((f) => f.name && f.name !== '.emptyFolderPlaceholder')
        .map((f) => `${storageFolder}/${f.name}`);

      if (filePathsToRemove.length > 0) {
        await clientToUse.storage.from('post-media').remove(filePathsToRemove);
      }
    }
  } catch (storageErr) {
    console.warn('[PostService] Media storage cleanup notice:', storageErr);
  }

  // 4. Notify all app subscribers of post state changes
  notifyListeners();

  return { success: true, postId };
};

// ==========================================
// 8. UPDATE POST (OWNER ONLY)
// ==========================================
export const updatePost = async (
  postId: string,
  userId: string,
  updates: {
    content?: string;
    domain?: string;
    is_private?: boolean;
  }
): Promise<FormattedPost> => {
  if (!postId) throw new Error('Post ID is required for editing.');
  const { data: { user: authUser } } = await supabase.auth.getUser();
  const effectiveUserId = userId || authUser?.id;
  if (!effectiveUserId) throw new Error('You must be signed in to edit a post.');

  // Verify ownership
  const { data: post, error: fetchError } = await supabase
    .from('posts')
    .select('id, user_id')
    .eq('id', postId)
    .single();

  if (fetchError || !post) throw new Error('Post could not be found.');
  if (post.user_id !== effectiveUserId && (!authUser || post.user_id !== authUser.id)) {
    throw new Error('You can only edit your own posts.');
  }

  const payload: any = {};
  if (updates.content !== undefined) payload.content = updates.content.trim();
  if (updates.domain !== undefined) payload.domain = updates.domain.toLowerCase();
  if (updates.is_private !== undefined) payload.is_private = updates.is_private;

  const { data: updatedPost, error: updateError } = await supabase
    .from('posts')
    .update(payload)
    .eq('id', postId)
    .select('*, profiles:user_id(id, name, username, role, avatar_url)')
    .single();

  if (updateError) {
    console.error('[PostService] updatePost error:', updateError);
    throw updateError;
  }

  const [formatted] = await attachPostMedia([updatedPost]);
  notifyListeners();
  return formatted;
};
