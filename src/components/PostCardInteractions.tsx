import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { Heart, MessageSquare, Share2, Bookmark } from 'lucide-react';
import {
  getPostInteractionSummary,
  setPostLiked,
  addComment,
  getComments,
  deleteComment,
  setPostSaved,
  subscribeToPostInteractions,
  PostInteractionSummary
} from '../lib/postInteractionService';
import InAppShareModal from './InAppShareModal';
import Dialog from './moderation/Dialog';
import ReportDialog from './moderation/ReportDialog';
import PostLikersModal from './PostLikersModal';
import { useToast } from '../context/ToastContext';
import VerifiedBadge from '@/components/common/VerifiedBadge';

function formatTimeAgo(isoString?: string | null): string {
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

export interface PostCardInteractionsProps {
  post: any;
  initialSummary?: PostInteractionSummary | null;
  onSaveToggle?: (saved: boolean, postId: string) => void;
  disableIndividualFetch?: boolean;
}

export default function PostCardInteractions({
  post,
  initialSummary = null,
  onSaveToggle,
  disableIndividualFetch = false
}: PostCardInteractionsProps) {
  const { user: currentUser } = useAuth();
  const toast = useToast();

  const [likeCount, setLikeCount] = useState<number>(initialSummary?.likeCount ?? post?.likes_count ?? 0);
  const [commentCount, setCommentCount] = useState<number>(initialSummary?.commentCount ?? post?.comments_count ?? 0);
  const [shareCount, setShareCount] = useState<number>(initialSummary?.shareCount ?? 0);
  const [reportCommentId, setReportCommentId] = useState<string | null>(null);
  const [saveCount, setSaveCount] = useState<number>(initialSummary?.saveCount ?? 0);
  const [isLiked, setIsLiked] = useState<boolean>(initialSummary?.likedByMe ?? false);
  const [isSaved, setIsSaved] = useState<boolean>(initialSummary?.savedByMe ?? false);

  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState<any[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');

  const [showShareModal, setShowShareModal] = useState(false);
  const [showLikersModal, setShowLikersModal] = useState(false);
  // While a choice is being saved, counts read a moment earlier must not undo it on screen.
  const isLiking = useRef(false);
  const isSaving = useRef(false);
  const [toastMessage] = useState('');
  const [commentToDelete, setCommentToDelete] = useState<string | null>(null);
  const closeDeleteComment = useCallback(() => setCommentToDelete(null), []);

  const showSummary = useCallback((summary: PostInteractionSummary) => {
    if (!isLiking.current) {
      setLikeCount(summary.likeCount);
      setIsLiked(summary.likedByMe);
    }
    if (!isSaving.current) {
      setSaveCount(summary.saveCount);
      setIsSaved(summary.savedByMe);
    }
    setCommentCount(summary.commentCount);
    setShareCount(summary.shareCount);
  }, []);

  // Sync state whenever parent passes an updated batch summary
  useEffect(() => {
    if (initialSummary) showSummary(initialSummary);
  }, [initialSummary, showSummary]);

  const fetchInteractions = useCallback(async () => {
    if (!post?.id) return;
    try {
      showSummary(await getPostInteractionSummary(post.id, currentUser?.id));
    } catch (err) {
      console.warn('[PostCardInteractions] Could not load the counts:', err);
    }
  }, [post?.id, currentUser?.id, showSummary]);

  // Only run individual REST query and per-post WebSocket channel if NOT batched by parent
  useEffect(() => {
    if (disableIndividualFetch || initialSummary) return;
    fetchInteractions();
    const unsub = subscribeToPostInteractions(post?.id, fetchInteractions);
    return () => unsub();
  }, [post?.id, disableIndividualFetch, initialSummary, fetchInteractions]);

  // 1. LIKE / UNLIKE HANDLER (TRIGGERS ONLY ON HEART CLICK)
  const handleLike = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!currentUser?.id) {
      toast.warning('Please sign in to like posts.');
      return;
    }
    if (isLiking.current) return;

    isLiking.current = true;
    const liked = !isLiked;
    const show = (value: boolean) => {
      setIsLiked(value);
      setLikeCount((count) => Math.max(0, count + (value ? 1 : -1)));
    };
    show(liked);
    try {
      await setPostLiked(post.id, currentUser.id, liked, post.author_id);
    } catch (err) {
      console.error('[PostCardInteractions] Like error:', err);
      show(!liked);
      toast.error('Unable to update like. Please try again.');
    } finally {
      isLiking.current = false;
    }
  };

  // 1B. OPEN LIKERS LIST (TRIGGERS WHEN CLICKING LIKE COUNT TEXT)
  const handleOpenLikers = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (likeCount > 0) {
      setShowLikersModal(true);
    }
  };

  // 2. TOGGLE COMMENTS
  const handleToggleComments = async () => {
    const nextState = !showComments;
    setShowComments(nextState);

    if (nextState && post?.id) {
      setLoadingComments(true);
      const list = await getComments(post.id);
      setComments(list);
      setLoadingComments(false);
    }
  };

  // 3. SUBMIT COMMENT
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser?.id) {
      toast.warning('Please sign in to comment.');
      return;
    }
    if (!commentText.trim()) return;

    const textToSubmit = commentText.trim();
    const shown = {
      id: `sending-${crypto.randomUUID()}`,
      post_id: post.id,
      user_id: currentUser.id,
      content: textToSubmit,
      created_at: new Date().toISOString(),
      profile: { ...currentUser, avatar_url: currentUser.avatar_url || currentUser.avatarUrl || null },
      sending: true
    };
    setCommentText('');
    setComments((prev) => [...prev, shown]);
    setCommentCount((prev) => prev + 1);

    try {
      const saved = await addComment(post.id, currentUser.id, textToSubmit, post.author_id);
      setComments((prev) => prev.map((c) => (c.id === shown.id ? saved || { ...shown, sending: false } : c)));
    } catch (err) {
      console.error('[PostCardInteractions] Comment error:', err);
      setComments((prev) => prev.filter((c) => c.id !== shown.id));
      setCommentCount((prev) => Math.max(0, prev - 1));
      // Give the words back, unless the member has already started writing something else.
      setCommentText((current) => current || textToSubmit);
      toast.error('Unable to post comment. Please try again.');
    }
  };

  // 4. DELETE COMMENT
  const handleDeleteComment = async () => {
    const index = comments.findIndex((c) => c.id === commentToDelete);
    if (!currentUser?.id || index < 0) return;

    const removed = comments[index];
    setCommentToDelete(null);
    setComments((prev) => prev.filter((c) => c.id !== removed.id));
    setCommentCount((prev) => Math.max(0, prev - 1));

    if (await deleteComment(removed.id, currentUser.id)) {
      toast.success('Comment deleted');
    } else {
      setComments((prev) => [...prev.slice(0, index), removed, ...prev.slice(index)]);
      setCommentCount((prev) => prev + 1);
      toast.error('Unable to delete comment. Please try again.');
    }
  };

  // 5. SHARE HANDLER (OPENS IN-APP SHARE SELECTION MODAL)
  const handleOpenShare = () => {
    if (!currentUser?.id) {
      toast.warning('Please sign in to share posts.');
      return;
    }
    setShowShareModal(true);
  };

  // 6. SAVE / UNSAVE HANDLER
  const handleSave = async () => {
    if (!currentUser?.id) {
      toast.warning('Please sign in to save posts.');
      return;
    }
    if (isSaving.current) return;

    isSaving.current = true;
    const saved = !isSaved;
    const show = (value: boolean) => {
      setIsSaved(value);
      setSaveCount((count) => Math.max(0, count + (value ? 1 : -1)));
      onSaveToggle?.(value, post.id);
    };
    show(saved);
    try {
      await setPostSaved(post.id, currentUser.id, saved);
    } catch (err) {
      console.error('[PostCardInteractions] Save error:', err);
      show(!saved);
      toast.error('Unable to update save. Please try again.');
    } finally {
      isSaving.current = false;
    }
  };

  return (
    <div className="post-interactions-container" style={{ marginTop: '14px', borderTop: '1px solid var(--border-subtle, #263750)', paddingTop: '10px' }}>
      {/* Toast Notification Banner */}
      {toastMessage && (
        <div
          style={{
            fontSize: '12px',
            color: 'var(--sinc-success)',
            backgroundColor: 'var(--sinc-success-surface)',
            padding: '6px 12px',
            borderRadius: '8px',
            marginBottom: '8px',
            textAlign: 'center',
            fontWeight: '600',
            border: '1px solid var(--sinc-success)'
          }}
        >
          {toastMessage}
        </div>
      )}

      {/* Interaction Buttons Row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {/* Like Group: Heart icon toggles like; Count text opens Likers Modal */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            borderRadius: '16px',
            backgroundColor: isLiked ? 'rgba(239, 68, 68, 0.12)' : 'transparent',
            padding: '2px 8px',
            border: isLiked ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid transparent',
            transition: 'all 0.15s ease'
          }}
        >
          <button
            type="button"
            onClick={handleLike}
            title={isLiked ? 'Unlike' : 'Like'}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              padding: '4px',
              color: isLiked ? 'var(--sinc-danger)' : 'var(--text-secondary, #a7b5ca)',
              transition: 'transform 0.15s ease'
            }}
          >
            <Heart size={16} fill={isLiked ? '#ef4444' : 'none'} color={isLiked ? 'var(--sinc-danger)' : 'currentColor'} />
          </button>

          <button
            type="button"
            className="post-action-btn"
            aria-label={`Liked by ${likeCount}`}
            onClick={handleOpenLikers}
            disabled={likeCount === 0}
            title={likeCount > 0 ? 'View who liked this post' : ''}
            style={{
              background: 'none',
              border: 'none',
              cursor: likeCount > 0 ? 'pointer' : 'default',
              padding: '4px 6px',
              color: isLiked ? 'var(--sinc-danger)' : 'var(--text-primary, #f3f6fc)',
              fontWeight: isLiked ? '700' : '600',
              fontSize: '13px'
            }}
          >
            <span>{likeCount}</span>
          </button>
        </div>

        {/* Comment Button */}
        <button
          type="button"
          className="post-action-btn"
          aria-label={`Comments, ${commentCount}`}
          aria-expanded={showComments}
          onClick={handleToggleComments}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            borderRadius: '16px',
            color: showComments ? 'var(--text-link)' : 'var(--text-secondary, #a7b5ca)',
            backgroundColor: showComments ? 'var(--sinc-brand-surface)' : 'transparent',
            fontWeight: '600',
            fontSize: '13px',
            transition: 'all 0.15s ease'
          }}
        >
          <MessageSquare size={16} />
          <span>{commentCount}</span>
        </button>

        {/* In-App Share Button */}
        <button
          type="button"
          className="post-action-btn"
          onClick={handleOpenShare}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            borderRadius: '16px',
            color: 'var(--text-secondary, #a7b5ca)',
            fontWeight: '600',
            fontSize: '13px',
            transition: 'all 0.15s ease'
          }}
        >
          <Share2 size={16} />
          <span>{shareCount > 0 ? shareCount : 'Share'}</span>
        </button>

        {/* Save Button */}
        <button
          type="button"
          className="post-action-btn"
          aria-pressed={isSaved}
          onClick={handleSave}
          style={{
            background: isSaved ? 'var(--sinc-brand-surface)' : 'none',
            border: isSaved ? '1px solid rgba(40, 120, 255, 0.3)' : '1px solid transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            borderRadius: '16px',
            color: isSaved ? 'var(--text-link)' : 'var(--text-secondary, #a7b5ca)',
            fontWeight: isSaved ? '700' : '600',
            fontSize: '13px',
            transition: 'all 0.15s ease'
          }}
        >
          <Bookmark size={16} fill={isSaved ? 'currentColor' : 'none'} />
          <span>{isSaved ? 'Saved' : 'Save'}</span>
        </button>
      </div>

      {/* Expandable Comments Drawer */}
      {showComments && (
        <div style={{ marginTop: '12px', borderTop: '1px solid var(--border-subtle, #263750)', paddingTop: '12px' }}>
          <h4 style={{ margin: '0 0 10px 0', fontSize: '13px', fontWeight: '700', color: 'var(--text-primary, #f3f6fc)' }}>
            Comments ({commentCount})
          </h4>

          {/* Comments List */}
          {loadingComments ? (
            <div style={{ fontSize: '12px', color: 'var(--text-muted, #7e8ea7)', textAlign: 'center', padding: '10px 0' }}>
              Loading comments...
            </div>
          ) : comments.length === 0 ? (
            <div style={{ fontSize: '12px', color: 'var(--text-muted, #7e8ea7)', fontStyle: 'italic', marginBottom: '10px' }}>
              No comments yet. Be the first to comment!
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px', maxHeight: '240px', overflowY: 'auto' }}>
              {comments.map((c) => {
                const isAuthor = currentUser?.id === c.user_id;
                const initials = (c.profile?.name || 'User')
                  .split(' ')
                  .filter(Boolean)
                  .map((n: string) => n[0])
                  .join('')
                  .substring(0, 2)
                  .toUpperCase();

                return (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '10px',
                      padding: '8px 12px',
                      background: 'var(--bg-surface, #0d1624)',
                      border: '1px solid var(--border-subtle, #1c2b40)',
                      borderRadius: '10px'
                    }}
                  >
                    <div style={{ width: '28px', height: '28px', borderRadius: '50%', background: 'var(--sinc-brand-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '700', fontSize: '11px', color: 'var(--text-link)', overflow: 'hidden', flexShrink: 0 }}>
                      {c.profile?.avatar_url ? (
                        <img src={c.profile.avatar_url} loading="lazy" decoding="async" alt={c.profile.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : (
                        initials
                      )}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary, #f3f6fc)' }}>
                          {c.profile?.name} <VerifiedBadge userId={c.user_id} size={14} />
                        </span>
                        <span style={{ fontSize: '10px', color: 'var(--text-muted, #7e8ea7)' }}>
                          {c.sending ? 'Sending...' : formatTimeAgo(c.created_at)}
                        </span>
                      </div>
                      <p style={{ margin: '3px 0 0 0', fontSize: '12px', color: 'var(--text-secondary, #a7b5ca)', lineHeight: '1.4' }}>
                        {c.content}
                      </p>
                    </div>

                    {isAuthor && !c.sending && (
                      <button
                        type="button"
                        className="sinc-inline-action"
                        onClick={() => setCommentToDelete(c.id)}
                        aria-label="Delete your comment"
                      >
                        Delete
                      </button>
                    )}
                    {!isAuthor && currentUser?.id && (
                      <button
                        type="button"
                        className="sinc-inline-action"
                        onClick={() => setReportCommentId(c.id)}
                        aria-label={`Report comment by ${c.profile?.name || 'this member'}`}
                      >
                        Report
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Comment Form Input */}
          <form onSubmit={handleAddComment} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              type="text"
              placeholder="Write a comment..."
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              style={{
                flex: 1,
                padding: '8px 14px',
                borderRadius: '16px',
                border: '1px solid var(--border-color, #263750)',
                fontSize: '12px',
                outline: 'none',
                backgroundColor: 'var(--bg-input, #101c2d)',
                color: 'var(--text-primary, #f3f6fc)'
              }}
            />
            <button
              type="submit"
              disabled={!commentText.trim()}
              style={{
                padding: '8px 16px',
                borderRadius: '16px',
                backgroundColor: commentText.trim() ? 'var(--sinc-brand)' : 'var(--border-color, #263750)',
                color: '#ffffff',
                border: 'none',
                fontWeight: '600',
                fontSize: '12px',
                cursor: commentText.trim() ? 'pointer' : 'default',
                transition: 'background 0.15s ease'
              }}
            >
              Send
            </button>
          </form>
        </div>
      )}

      {reportCommentId && (
        <ReportDialog open targetType="comment" targetId={reportCommentId} onClose={() => setReportCommentId(null)} />
      )}

      {/* In-App Share Modal */}
      {showShareModal && (
        <InAppShareModal
          postId={post?.id}
          postAuthorId={post?.author_id}
          onClose={() => setShowShareModal(false)}
          onShareSuccess={(newShareCount) => {
            if (typeof newShareCount === 'number') {
              setShareCount(newShareCount);
            }
          }}
        />
      )}

      {/* Who Liked This Post Modal */}
      <Dialog
        open={!!commentToDelete}
        onClose={closeDeleteComment}
        tone="danger"
        title="Delete this comment?"
        description="It will be removed for everyone. You cannot undo this."
        footer={
          <>
            <button type="button" className="sinc-btn sinc-btn-secondary" onClick={closeDeleteComment}>
              Cancel
            </button>
            <button type="button" className="sinc-btn sinc-btn-danger" onClick={handleDeleteComment}>
              Delete comment
            </button>
          </>
        }
      >
        {null}
      </Dialog>

      {showLikersModal && (
        <PostLikersModal
          postId={post?.id}
          onClose={() => setShowLikersModal(false)}
        />
      )}
    </div>
  );
}
