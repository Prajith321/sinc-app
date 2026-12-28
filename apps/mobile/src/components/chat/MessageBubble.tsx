import React, { memo } from 'react';
import { Linking, Pressable, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import {
  attachmentKind, clockTime, firstName, groupReactions, isEmojiOnly, messageText, parseSharedPost, splitLinks,
  type ChatAttachment, type ChatConversation, type ChatMessage, type DeliveryStatus, type OutboxItem,
} from '@sinc/shared';
import { AppText, Avatar } from '@/components/ui';
import { fetchSharedPost } from '@/features/api';
import { useChat } from '@/hooks/useChat';
import { fonts, useTheme } from '@/theme';
import { FileRow, MediaThumb, useOpenFile } from './Media';
import { Highlight, statusLabel, Ticks } from './parts';
import { VerifiedBadge } from '@/components/VerifiedBadge';

const SWIPE = 56;

function SharedPost({ postId, mine }: { postId: string; mine: boolean }) {
  const { me } = useChat();
  const post = useQuery({ queryKey: ['posts', 'one', postId], queryFn: () => fetchSharedPost(postId, me) });
  const tone = mine ? 'onBrand' : 'primary';
  if (post.isPending) return <AppText variant="footnote" tone={tone}>Loading post…</AppText>;
  if (!post.data) return <AppText variant="footnote" tone={tone}>This post is no longer available.</AppText>;
  return (
    <Pressable onPress={() => router.push({ pathname: '/post/[id]', params: { id: postId } })} accessibilityRole="link" accessibilityLabel={`Post by ${post.data.author?.name ?? 'a member'}: ${post.data.content}`} style={{ gap: 2, minHeight: 44 }}>
      <AppText variant="caption" tone={tone}>Post by {post.data.author?.name ?? 'a member'}</AppText>
      {post.data.content ? <AppText tone={tone} numberOfLines={4}>{post.data.content}</AppText> : null}
      <AppText variant="footnote" tone={tone} style={{ fontFamily: fonts.semibold }}>View post</AppText>
    </Pressable>
  );
}

function mediaSize(list: Pick<ChatAttachment, 'width' | 'height'>[], max: number) {
  if (list.length > 1) return { width: (max - 4) / 2, height: (max - 4) / 2 };
  const { width = 4, height = 3 } = list[0];
  return { width: max, height: max / Math.min(1.9, Math.max(0.75, width / height)) };
}

export interface MessageBubbleProps {
  message: ChatMessage;
  conversation: ChatConversation;
  first: boolean;
  last: boolean;
  status?: DeliveryStatus;
  pending?: OutboxItem<string>;
  flash: boolean;
  query: string;
  onMenu: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string) => void;
  onReply: (m: ChatMessage) => void;
  onJump: (id: string, createdAt: string) => void;
  onOpenMedia: (items: ChatAttachment[], index: number) => void;
}

function MessageBubble({ message: m, conversation, first, last, status, pending, flash, query, onMenu, onReact, onReply, onJump, onOpenMedia }: MessageBubbleProps) {
  const t = useTheme();
  const { me, client } = useChat();
  const openFile = useOpenFile();
  const { width: screen } = useWindowDimensions();
  const mine = m.sender_id === me;
  const live = !m.deleted_at && !pending;
  const canReply = live && !conversation.is_blocked;

  const drag = useSharedValue(0);
  const pan = usePanGesture({
    enabled: canReply && m.kind === 'text',
    // Only a clear sideways swipe to the right counts, so scrolling the list is never caught.
    activeOffsetX: [-1000, 16],
    failOffsetY: [-10, 10],
    onUpdate: (e) => {
      drag.value = Math.max(0, Math.min(e.translationX - 16, SWIPE + 16));
    },
    onDeactivate: () => {
      if (drag.value >= SWIPE) scheduleOnRN(onReply, m);
    },
    onFinalize: () => {
      drag.value = withTiming(0, { duration: 160 });
    },
  });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: drag.value }] }));
  const hint = useAnimatedStyle(() => ({ opacity: Math.min(1, drag.value / SWIPE) }));

  if (m.kind === 'system') return <AppText variant="caption" tone="muted" style={{ textAlign: 'center', paddingVertical: t.space[2], paddingHorizontal: t.space[6] }}>{m.content}</AppText>;

  const group = conversation.type === 'group';
  const nameOf = (id: string) => (id === me ? 'You' : firstName(conversation.members.find((x) => x.id === id)?.name));
  const shared = m.deleted_at ? null : parseSharedPost(m.content);
  const isFile = (a: { mime: string }) => attachmentKind(a.mime) === 'file';
  const media = m.attachments.filter((a) => !isFile(a));
  const files = m.attachments.filter(isFile);
  // Files still on this device are shown from there; they have no path yet.
  const unsentMedia = pending ? pending.files.filter((f) => !isFile(f)) : [];
  const unsentFiles = pending ? pending.files.filter(isFile) : [];
  const big = !m.deleted_at && !m.attachments.length && !pending?.files.length && !m.reply_to && isEmojiOnly(m.content);
  const onBrand = mine && !big && !m.deleted_at;
  const text = onBrand ? t.c.textOnBrand : m.deleted_at ? t.c.textMuted : t.c.textPrimary;
  const faint = onBrand ? 'rgba(255,255,255,0.8)' : t.c.textMuted;
  const max = Math.min(280, screen * 0.7);
  const size = media.length || unsentMedia.length ? mediaSize(media.length ? media : unsentMedia, max) : null;
  const parts = splitLinks(m.content);
  const hasControls = !!(m.reply_to || m.attachments.length || shared || parts.some((p) => p.type === 'link'));
  const menu = live ? () => onMenu(m) : undefined;
  const state = pending ? (pending.state === 'failed' ? 'Not sent' : 'Sending') : statusLabel(status);
  const spoken = `${nameOf(m.sender_id)}: ${messageText(m)}. ${clockTime(m.created_at)}${m.edited_at ? ', edited' : ''}${state ? `, ${state}` : ''}`;

  const meta = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <AppText variant="caption" style={{ color: faint }}>{m.edited_at && !m.deleted_at ? 'Edited ' : ''}{clockTime(m.created_at)}</AppText>
      {pending?.state === 'sending' ? <Ionicons name="time-outline" size={13} color={faint} /> : null}
      {status && !m.deleted_at ? <Ticks status={status} color={faint} readColor={big ? t.x.accent : '#A9E4FF'} /> : null}
    </View>
  );

  return (
    <View style={{ paddingTop: first ? t.space[2] : 2, backgroundColor: flash ? t.c.brandSurface : undefined, borderRadius: t.radius.md }}>
      {canReply ? <Animated.View style={[{ position: 'absolute', left: 4, top: 0, bottom: 0, justifyContent: 'center' }, hint]}><Ionicons name="arrow-undo" size={20} color={t.x.accent} /></Animated.View> : null}
      <GestureDetector gesture={pan}>
        <Animated.View style={[{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space[2], alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '84%' }, slide]}>
          {group && !mine ? <View style={{ width: 28 }}>{last ? <Avatar uri={m.sender?.avatar_url} name={m.sender?.name} size={28} /> : null}</View> : null}
          <View style={{ flexShrink: 1, alignItems: mine ? 'flex-end' : 'flex-start' }}>
            {group && !mine && first ? <AppText variant="caption" tone="secondary" style={{ marginLeft: t.space[3], marginBottom: 2, fontFamily: fonts.semibold }}>{m.sender?.name ?? 'Deleted account'}<VerifiedBadge userId={m.sender_id} size={13} /></AppText> : null}
            <Pressable
              onLongPress={menu}
              delayLongPress={350}
              accessible={!hasControls}
              accessibilityLabel={hasControls ? undefined : spoken}
              accessibilityHint={menu ? 'Long press for options' : undefined}
              accessibilityActions={menu ? [{ name: 'options', label: 'Message options' }, ...(canReply ? [{ name: 'reply', label: 'Reply' }] : [])] : undefined}
              onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'reply' ? onReply(m) : menu?.())}
              testID={`message-${m.id}`}
              style={{
                gap: 4,
                paddingHorizontal: big ? 4 : size ? 4 : 12,
                paddingTop: size ? 4 : 8,
                paddingBottom: 6,
                borderRadius: 18,
                borderBottomRightRadius: mine && last ? 6 : 18,
                borderBottomLeftRadius: !mine && last ? 6 : 18,
                backgroundColor: big ? undefined : onBrand ? t.c.brand : t.c.bgCard,
                borderWidth: onBrand || big ? 0 : 1,
                borderColor: t.x.hairline,
              }}
            >
              {m.forwarded && !m.deleted_at ? <AppText variant="caption" style={{ color: faint }}>Forwarded</AppText> : null}
              {m.reply_to && !m.deleted_at ? (
                <Pressable onPress={() => onJump(m.reply_to!.id, m.reply_to!.created_at)} onLongPress={menu} accessibilityRole="button" accessibilityLabel={`Reply to ${nameOf(m.reply_to.sender_id)}: ${messageText(m.reply_to)}. Go to message`} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: t.space[2], borderRadius: 10, backgroundColor: onBrand ? 'rgba(255,255,255,0.16)' : t.c.bgSurfaceSecondary }}>
                  <AppText variant="caption" style={{ color: onBrand ? text : t.x.accent, fontFamily: fonts.semibold }}>{nameOf(m.reply_to.sender_id)}</AppText>
                  <AppText variant="footnote" numberOfLines={1} style={{ color: faint }}>{messageText(m.reply_to)}</AppText>
                </Pressable>
              ) : null}
              {size ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, width: max }}>
                  {media.map((a, i) => <MediaThumb key={a.path} attachment={a} {...size} onPress={() => onOpenMedia(media, i)} />)}
                  {!media.length && unsentMedia.map((f) => <MediaThumb key={f.source} attachment={{ path: '', name: f.name, mime: f.mime }} localUri={f.source} {...size} />)}
                </View>
              ) : null}
              {files.map((a) => <FileRow key={a.path} attachment={a} onBrand={onBrand} onPress={() => openFile(a)} />)}
              {!files.length && unsentFiles.map((f) => <FileRow key={f.source} attachment={f} onBrand={onBrand} />)}
              {/* The time sits beside a short message and drops below a long one. */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'flex-end', columnGap: 10, paddingHorizontal: size ? 8 : 0 }}>
                {m.deleted_at ? <AppText variant="footnote" tone="muted">{mine ? 'You deleted this message' : 'This message was deleted'}</AppText>
                  : shared ? <SharedPost postId={shared.postId} mine={onBrand} />
                  : m.content ? (
                    <AppText style={{ flexGrow: 1, color: text, ...(big ? { fontSize: 38, lineHeight: 48 } : null) }}>
                      {parts.map((p, i) => (p.type === 'link'
                        ? <AppText key={i} onPress={() => void Linking.openURL(p.value)} onLongPress={menu} accessibilityRole="link" style={{ color: onBrand ? text : t.x.accent, textDecorationLine: 'underline' }}>{p.value}</AppText>
                        : <Highlight key={i} text={p.value} query={query} color={onBrand ? '#FFE08A' : undefined} />))}
                    </AppText>
                  ) : null}
                {hasControls && menu
                  ? <Pressable onPress={menu} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Message options. ${clockTime(m.created_at)}${state ? `, ${state}` : ''}`}>{meta}</Pressable>
                  : meta}
              </View>
            </Pressable>
            {pending?.state === 'sending' && pending.files.length ? (
              <View accessibilityRole="progressbar" accessibilityLabel="Uploading" accessibilityValue={{ min: 0, max: 100, now: Math.round(pending.progress * 100) }} style={{ width: 120, height: 4, marginTop: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: t.c.bgSurfaceSecondary }}>
                <View style={{ width: `${pending.progress * 100}%`, height: 4, backgroundColor: t.x.accent }} />
              </View>
            ) : null}
            {pending?.state === 'failed' ? (
              <View accessibilityRole="alert" style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', columnGap: t.space[4] }}>
                <AppText variant="caption" tone="danger">Not sent. {pending.error}</AppText>
                {([['Retry', () => client.retry(m.id)], ['Delete', () => client.discard(m.id)]] as const).map(([label, run]) => (
                  <Pressable key={label} onPress={run} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}><AppText variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>{label}</AppText></Pressable>
                ))}
              </View>
            ) : null}
            {m.reactions.length && !m.deleted_at ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: -4, paddingHorizontal: 6 }}>
                {groupReactions(m.reactions, me).map((r) => (
                  <Pressable
                    key={r.emoji}
                    onPress={() => onReact(m, r.emoji)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityState={{ selected: r.mine }}
                    accessibilityLabel={`${r.emoji} from ${r.users.map(nameOf).join(', ')}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 28, paddingHorizontal: 8, borderRadius: 14, borderWidth: 1, borderColor: r.mine ? t.x.accent : t.x.hairline, backgroundColor: r.mine ? t.c.brandSurface : t.c.bgCard }}
                  >
                    <AppText variant="footnote">{r.emoji}</AppText>
                    {r.count > 1 ? <AppText variant="caption" tone="secondary">{r.count}</AppText> : null}
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

export default memo(MessageBubble);
