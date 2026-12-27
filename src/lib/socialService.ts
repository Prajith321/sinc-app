import { supabase, isSupabaseConfigured } from './supabase';
import { createNotification } from '../notifications/services/notificationService';
import { checkBlockStatus, isBlockedSync } from './blockService';
import { resolveFollowStatus } from './followStatus';

// In-memory reactive state for mock mode & fallback state
let localFollowRequests: any[] = [
  { id: 'fr-1', follower_user_id: 'u1', following_user_id: 'u3', status: 'accepted', created_at: new Date().toISOString() },
  { id: 'fr-2', follower_user_id: 'u2', following_user_id: 'u1', status: 'pending', created_at: new Date().toISOString() },
  { id: 'fr-3', follower_user_id: 'u1', following_user_id: 'u6', status: 'accepted', created_at: new Date().toISOString() }
];

const listeners = new Set<() => void>();
const notifyListeners = () => {
  listeners.forEach((fn) => fn());
};

export const subscribeToLocalState = (fn: () => void): (() => boolean) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// ==========================================
// SEARCH PROFILES SERVICE
// ==========================================
export const searchProfiles = async (query: string = '', currentUserId: string = ''): Promise<any[]> => {
  const qClean = query.replace(/^@/, '').toLowerCase().trim();

  if (isSupabaseConfigured) {
    try {
      let req = supabase.from('profiles').select('id, name, username, role, bio, avatar_url, skills, domains');
      if (qClean) {
        req = req.or(`name.ilike.%${qClean}%,username.ilike.%${qClean}%,role.ilike.%${qClean}%`);
      }
      const { data, error } = await req;
      
      console.log('PROFILE SEARCH TERM:', query);
      console.log('PROFILE SEARCH DATA:', data);
      if (error) {
        console.error('PROFILE SEARCH SUPABASE ERROR:', error);
      }

      if (!error && data) {
        const dbProfiles = data.map((p: any) => ({
          id: p.id,
          name: p.name || 'User',
          username: p.username || 'user',
          role: p.role || 'Member',
          bio: p.bio || '',
          avatarUrl: p.avatar_url || null,
          avatar_url: p.avatar_url || null,
          skills: p.skills || [],
          domains: p.domains || [],
          location: '',
          is_verified: false
        }));

        const otherMatches = dbProfiles.filter((u: any) => u.id !== currentUserId && !isBlockedSync(currentUserId, u.id));
        return otherMatches;
      }
      return [];
    } catch (e) {
      console.error('Supabase profile search error:', e);
      return [];
    }
  }

  // No backend configured: return no results rather than inventing people.
  return [];
};

// ==========================================
// FOLLOW REQUEST SERVICE
// ==========================================
export const getFollowStatus = async (
  currentUserId: string | null | undefined,
  targetUserId: string | null | undefined
): Promise<any> => {
  if (!currentUserId || !targetUserId || currentUserId === targetUserId) {
    return { status: 'self', request: null };
  }

  // Check if a block exists between the two users
  const blockInfo = await checkBlockStatus(currentUserId, targetUserId);
  if (blockInfo.isBlocked) {
    if (blockInfo.blockedByMe) {
      return { status: 'blocked_by_me', isBlocked: true, blockedByMe: true, request: null };
    }
    return { status: 'none', isBlocked: true, blockedByTarget: true, request: null };
  }

  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('follow_requests')
        .select('*')
        .or(`and(follower_user_id.eq.${currentUserId},following_user_id.eq.${targetUserId}),and(follower_user_id.eq.${targetUserId},following_user_id.eq.${currentUserId})`);

      if (!error && data) return resolveFollowStatus(data, currentUserId);
    } catch (e) {
      console.warn('Supabase getFollowStatus error:', e);
    }
  }

  // Local fallback state
  const req = localFollowRequests.find(
    (r) =>
      (r.follower_user_id === currentUserId && r.following_user_id === targetUserId) ||
      (r.follower_user_id === targetUserId && r.following_user_id === currentUserId)
  );

  if (!req) return { status: 'none', request: null };
  if (req.status === 'accepted') return { status: 'accepted', request: req };
  if (req.status === 'pending') {
    if (req.follower_user_id === currentUserId) return { status: 'pending_sent', request: req };
    return { status: 'pending_received', request: req };
  }
  return { status: 'none', request: req };
};

// Batched follow status query across multiple user IDs
export const getBatchFollowStatuses = async (
  currentUserId: string | null | undefined,
  targetUserIds: string[] = []
): Promise<Record<string, string>> => {
  if (!currentUserId || !targetUserIds || targetUserIds.length === 0) return {};

  const statuses: Record<string, string> = {};
  targetUserIds.forEach((id) => {
    statuses[id] = id === currentUserId ? 'self' : 'none';
  });

  const validTargetIds = targetUserIds.filter((id) => id && id !== currentUserId);
  if (validTargetIds.length === 0) return statuses;

  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('follow_requests')
        .select('id, follower_user_id, following_user_id, status')
        .or(
          `and(follower_user_id.eq.${currentUserId},following_user_id.in.(${validTargetIds.join(',')})),and(following_user_id.eq.${currentUserId},follower_user_id.in.(${validTargetIds.join(',')}))`
        );

      if (!error && data) {
        validTargetIds.forEach((id) => {
          const rows = data.filter((r: any) => r.follower_user_id === id || r.following_user_id === id);
          statuses[id] = resolveFollowStatus(rows, currentUserId).status;
        });
        return statuses;
      }
    } catch (e) {
      console.warn('[socialService] getBatchFollowStatuses error:', e);
    }
  }

  // Local fallback
  validTargetIds.forEach((targetId) => {
    const req = localFollowRequests.find(
      (r) =>
        (r.follower_user_id === currentUserId && r.following_user_id === targetId) ||
        (r.follower_user_id === targetId && r.following_user_id === currentUserId)
    );
    if (req) {
      if (req.status === 'accepted') statuses[targetId] = 'accepted';
      else if (req.status === 'pending') {
        statuses[targetId] = req.follower_user_id === currentUserId ? 'pending_sent' : 'pending_received';
      }
    }
  });

  return statuses;
};

export const sendFollowRequest = async (currentUserId: string, targetUserId: string): Promise<any> => {
  if (!currentUserId || !targetUserId || currentUserId === targetUserId) {
    return { success: false, error: 'Cannot follow yourself or invalid user IDs' };
  }

  // Enforce blocking rules
  const blockInfo = await checkBlockStatus(currentUserId, targetUserId);
  if (blockInfo.isBlocked) {
    return { success: false, error: 'You cannot follow this user.' };
  }

  console.log('[socialService] sendFollowRequest:', { currentUserId, targetUserId });

  if (isSupabaseConfigured) {
    try {
      // 1. Check if a follow request already exists in Supabase
      const { data: existing, error: existingErr } = await supabase
        .from('follow_requests')
        .select('*')
        .eq('follower_user_id', currentUserId)
        .eq('following_user_id', targetUserId)
        .maybeSingle();

      if (existingErr) {
        console.error('[socialService] Error checking existing follow request:', existingErr);
        return { success: false, error: existingErr.message };
      }

      // Helper to fetch sender profile for notification attribution
      const getSenderProfile = async () => {
        try {
          const { data: pData } = await supabase
            .from('profiles')
            .select('id, name, username, avatar_url, role')
            .eq('id', currentUserId)
            .maybeSingle();
          if (pData) {
            const senderName = pData.username || pData.name || 'user';
            return {
              username: senderName,
              profile: {
                id: pData.id,
                name: pData.name || senderName,
                username: pData.username || senderName,
                role: pData.role || 'Member',
                avatarUrl: pData.avatar_url || null,
                avatar_url: pData.avatar_url || null
              }
            };
          }
        } catch (e) {}
        return { username: 'user', profile: null };
      };

      if (existing) {
        console.log('[socialService] Existing follow request found:', existing);
        if (existing.status === 'pending') {
          return { success: true, status: 'pending', request: existing };
        }
        if (existing.status === 'accepted') {
          return { success: true, status: 'accepted', request: existing };
        }

        // If previously rejected, allow re-requesting
        const { data: updatedReq, error: updateErr } = await supabase
          .from('follow_requests')
          .update({ status: 'pending', updated_at: new Date().toISOString() })
          .eq('id', existing.id)
          .select()
          .single();

        if (updateErr) {
          console.error('[socialService] Error resetting follow request:', updateErr);
          return { success: false, error: updateErr.message };
        }

        const { username: senderUsername, profile: senderProfile } = await getSenderProfile();
        await createNotification({
          recipientId: targetUserId,
          actorId: currentUserId,
          type: 'follow_request',
          title: 'Follow Request',
          message: `@${senderUsername} sent you a follow request.`,
          entityType: 'follow_request',
          entityId: updatedReq.id,
          actorObj: senderProfile
        });

        notifyListeners();
        return { success: true, status: 'pending', request: updatedReq };
      }

      // 2. Insert new follow request into Supabase
      const { data: newReq, error: insertErr } = await supabase
        .from('follow_requests')
        .insert([{ follower_user_id: currentUserId, following_user_id: targetUserId, status: 'pending' }])
        .select()
        .single();

      if (insertErr) {
        console.error('[socialService] Error inserting follow request:', insertErr);
        return { success: false, error: insertErr.message };
      }

      // 3. Immediately create notification for recipient
      const { username: senderUsername, profile: senderProfile } = await getSenderProfile();
      await createNotification({
        recipientId: targetUserId,
        actorId: currentUserId,
        type: 'follow_request',
        title: 'Follow Request',
        message: `@${senderUsername} sent you a follow request.`,
        entityType: 'follow_request',
        entityId: newReq.id,
        actorObj: senderProfile
      });

      notifyListeners();
      return { success: true, status: 'pending', request: newReq };
    } catch (e: any) {
      console.error('[socialService] sendFollowRequest exception:', e);
      return { success: false, error: e?.message || 'Failed to send follow request' };
    }
  }

  // Local fallback state
  let existingReq = localFollowRequests.find(
    (r) => r.follower_user_id === currentUserId && r.following_user_id === targetUserId
  );
  if (!existingReq) {
    existingReq = {
      id: `fr-${Date.now()}`,
      follower_user_id: currentUserId,
      following_user_id: targetUserId,
      status: 'pending',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    localFollowRequests.push(existingReq);
    notifyListeners();
  } else if (existingReq.status === 'rejected') {
    existingReq.status = 'pending';
    existingReq.updated_at = new Date().toISOString();
    notifyListeners();
  } else if (existingReq.status === 'pending') {
    return { success: true, status: 'pending', request: existingReq };
  } else if (existingReq.status === 'accepted') {
    return { success: true, status: 'accepted', request: existingReq };
  }

  await createNotification({
    recipientId: targetUserId,
    actorId: currentUserId,
    type: 'follow_request',
    title: 'Follow Request',
    message: `@${currentUserId} sent you a follow request.`,
    entityType: 'follow_request',
    entityId: existingReq.id
  });

  return { success: true, status: 'pending', request: existingReq };
};

export const respondToFollowRequest = async (
  requestId: string | null | undefined,
  currentUserId: string | null | undefined,
  targetUserId: string | null | undefined,
  newStatus: string
): Promise<any> => {
  console.log('[socialService] respondToFollowRequest:', { requestId, currentUserId, targetUserId, newStatus });

  if (!currentUserId || !targetUserId) {
    return { success: false, error: 'Missing current user ID or target user ID' };
  }

  if (isSupabaseConfigured) {
    try {
      let cleanReqId = requestId;
      if (cleanReqId && typeof cleanReqId === 'string' && cleanReqId.startsWith('fr-notif-')) {
        cleanReqId = cleanReqId.replace('fr-notif-', '');
      }

      const nowIso = new Date().toISOString();
      const updatePayload = {
        status: newStatus,
        updated_at: nowIso
      };

      const performUpdate = async (matchColumn: string, matchVal: string) => {
        const { data, error } = await supabase
          .from('follow_requests')
          .update(updatePayload)
          .eq(matchColumn, matchVal)
          .eq('following_user_id', currentUserId)
          .select()
          .maybeSingle();

        if (error) {
          console.error('[socialService] Failed to update follow request:', error.message);
          return null;
        }
        return data;
      };

      let updatedReq = null;
      if (cleanReqId && !cleanReqId.startsWith('fr-')) {
        updatedReq = await performUpdate('id', cleanReqId);
      }

      if (!updatedReq && targetUserId) {
        updatedReq = await performUpdate('follower_user_id', targetUserId);
      }

      if (!updatedReq) {
        console.warn('[socialService] No matching follow request found to update:', { requestId, currentUserId, targetUserId, newStatus });
        return { success: false, error: 'Follow request not found or not authorized to update' };
      }

      // Mark the recipient's follow request notification as read
      try {
        await supabase
          .from('notifications')
          .update({ is_read: true })
          .eq('recipient_id', currentUserId)
          .eq('actor_id', targetUserId)
          .eq('type', 'follow_request');

        if (cleanReqId) {
          await supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('recipient_id', currentUserId)
            .eq('entity_id', cleanReqId);
        }
      } catch (err) {
        console.warn('[socialService] Error marking notification read:', err);
      }

      // If accepted, notify the original requester
      if (newStatus === 'accepted') {
        let responderUsername = 'user';
        let responderProfile: any = null;
        try {
          const { data: pData } = await supabase
            .from('profiles')
            .select('id, name, username, avatar_url, role')
            .eq('id', currentUserId)
            .maybeSingle();
          if (pData) {
            responderUsername = pData.username || pData.name || 'user';
            responderProfile = {
              id: pData.id,
              name: pData.name || responderUsername,
              username: pData.username || responderUsername,
              role: pData.role || 'Member',
              avatarUrl: pData.avatar_url || null,
              avatar_url: pData.avatar_url || null
            };
          }
        } catch (e) {}

        await createNotification({
          recipientId: targetUserId,
          actorId: currentUserId,
          type: 'follow_accepted',
          title: 'Follow Accepted',
          message: `@${responderUsername} accepted your follow request.`,
          entityType: 'user',
          entityId: currentUserId,
          actorObj: responderProfile
        });
      }

      notifyListeners();
      return { success: true, status: newStatus, request: updatedReq };
    } catch (e: any) {
      console.error('[socialService] respondToFollowRequest exception:', e);
      return { success: false, error: e?.message || 'Failed to respond to follow request' };
    }
  }

  // Local fallback state
  localFollowRequests = localFollowRequests.map((r) => {
    if (
      (r.id === requestId) ||
      (r.follower_user_id === targetUserId && r.following_user_id === currentUserId)
    ) {
      return { ...r, status: newStatus, updated_at: new Date().toISOString() };
    }
    return r;
  });
  notifyListeners();

  if (newStatus === 'accepted') {
    await createNotification({
      recipientId: targetUserId,
      actorId: currentUserId,
      type: 'follow_accepted',
      title: 'Follow Accepted',
      message: 'accepted your follow request',
      entityType: 'user',
      entityId: currentUserId
    });
  }

  return { success: true, status: newStatus };
};

export const removeFollow = async (
  currentUserId: string,
  targetUserId: string
): Promise<{ success: boolean; error?: string }> => {
  if (!currentUserId || !targetUserId) {
    return { success: false, error: 'Invalid user IDs' };
  }

  if (isSupabaseConfigured) {
    try {
      const { error } = await supabase
        .from('follow_requests')
        .delete()
        .or(
          `and(follower_user_id.eq.${currentUserId},following_user_id.eq.${targetUserId}),and(follower_user_id.eq.${targetUserId},following_user_id.eq.${currentUserId})`
        );

      if (error) {
        console.error('[socialService] removeFollow error:', error);
        return { success: false, error: error.message };
      }

      notifyListeners();
      return { success: true };
    } catch (e: any) {
      console.error('[socialService] removeFollow exception:', e);
      return { success: false, error: e?.message || 'Failed to remove follow relationship' };
    }
  }

  localFollowRequests = localFollowRequests.filter(
    (r) =>
      !(r.follower_user_id === currentUserId && r.following_user_id === targetUserId) &&
      !(r.follower_user_id === targetUserId && r.following_user_id === currentUserId)
  );
  notifyListeners();
  return { success: true };
};

export const initGlobalPostsRealtime = (): void => {
  // Deprecated: Realtime post events are authoritatively managed via postService.subscribeToPosts
};

export interface CreatePostSocialParams {
  authorId: string;
  authorName?: string;
  authorRole?: string;
  avatarUrl?: string | null;
  title?: string;
  content?: string;
  domainId?: string;
  mediaType?: string;
  mediaUrl?: string | null;
  codeSnippet?: string | null;
  codeLanguage?: string | null;
}

export const createPost = async ({
  authorId,
  authorName,
  authorRole,
  avatarUrl,
  title,
  content,
  domainId = 'tech',
  mediaType = 'none',
  mediaUrl = null,
  codeSnippet: _codeSnippet = null,
  codeLanguage: _codeLanguage = null
}: CreatePostSocialParams): Promise<any> => {
  if (!authorId || (!title && !content)) return null;

  const effectiveType = mediaType === 'image' || mediaType === 'video' ? mediaType : mediaUrl ? 'image' : 'text';

  const payload = {
    user_id: authorId,
    content: (content || title || '').trim(),
    image_url: effectiveType === 'image' ? mediaUrl : null,
    video_url: effectiveType === 'video' ? mediaUrl : null,
    domain: (domainId || 'tech').toLowerCase(),
    post_type: effectiveType
  };

  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('posts')
        .insert([payload])
        .select('*, profiles:user_id(id, name, role, avatar_url)')
        .single();

      if (!error && data) {
        return {
          id: data.id,
          user_id: data.user_id,
          author_id: data.user_id,
          author: data.profiles?.name || authorName || 'User',
          role: data.profiles?.role || authorRole || 'Member',
          avatar_url: data.profiles?.avatar_url || avatarUrl || null,
          title: data.content?.substring(0, 50) || title || 'Post',
          content: data.content || content,
          domain_id: data.domain || domainId,
          mediaType: data.post_type || mediaType,
          mediaUrl: data.image_url || data.video_url || mediaUrl,
          created_at: data.created_at
        };
      }
    } catch (e) {
      console.warn('Supabase createPost exception:', e);
    }
  }

  return null;
};

export const getUserPosts = async (userId: string, userObj: any = null): Promise<any[]> => {
  if (!userId && !userObj) return [];
  const targetId = userId || userObj?.id;

  if (isSupabaseConfigured && targetId) {
    try {
      const { data, error } = await supabase
        .from('posts')
        .select('*, profiles:user_id(id, name, role, avatar_url)')
        .eq('user_id', targetId)
        .order('created_at', { ascending: false });

      if (!error && data) {
        return data.map((p: any) => ({
          id: p.id,
          user_id: p.user_id,
          author_id: p.user_id,
          author: p.profiles?.name || userObj?.name || 'User',
          role: p.profiles?.role || userObj?.role || 'Member',
          avatar_url: p.profiles?.avatar_url || userObj?.avatar_url || null,
          title: p.content?.substring(0, 50) || 'Post',
          content: p.content || '',
          domain_id: p.domain || 'tech',
          mediaType: p.post_type || (p.image_url ? 'image' : p.video_url ? 'video' : 'none'),
          mediaUrl: p.image_url || p.video_url || null,
          created_at: p.created_at
        }));
      }
    } catch (e) {
      console.warn('Supabase getUserPosts exception:', e);
    }
  }

  return [];
};

function formatTimeAgo(isoString: string | null | undefined): string {
  if (!isoString) return 'Just now';
  const diffMs = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}
