import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, View } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  chatErrorText, chatKeys, continuesGroup, conversationTitle, dayKey, dayLabel, deliveryStatus, firstName, isEditable, lastSeenLabel, otherMember, parseSharedPost, QUICK_REACTIONS,
  type ChatAttachment, type ChatConversation, type ChatMessage,
} from '@sinc/shared';
import { ChatComposer, type ComposerMode } from '@/components/chat/ChatComposer';
import { ForwardList } from '@/components/chat/ForwardList';
import { MediaViewer } from '@/components/chat/Media';
import MessageBubble from '@/components/chat/MessageBubble';
import { ConversationAvatar } from '@/components/chat/parts';
import { ActionList, Confirm, Sheet, useSheet, type SheetAction } from '@/components/chat/Sheet';
import { goBack } from '@/components/HeaderCancel';
import { SearchField } from '@/components/SearchField';
import { AppText, Badge, Button, EmptyState, ErrorState, IconButton, PressableScale, RowSkeleton } from '@/components/ui';
import { useAttempt, useChat, useConversation, useDebounced, useHistory, useOutbox, useTyping } from '@/hooks/useChat';
import { useModeration } from '@/providers/ModerationProvider';
import { useToast } from '@/providers/ToastProvider';
import { contentFrame, fonts, useTheme } from '@/theme';
import { VerifiedBadge } from '@/components/VerifiedBadge';

interface JumpTarget {
  id: string;
  createdAt: string;
}

export default function ConversationScreen() {
  const insets = useSafeAreaInsets();
  const { id, message, at } = useLocalSearchParams<{ id: string; message?: string; at?: string }>();
  const { conversation, failed, error, missing, retry } = useConversation(id);
  const screen = <Stack.Screen options={{ headerShown: false, fullScreenGestureEnabled: false }} />;
  if (conversation) return <>{screen}<Room key={id} conversation={conversation} jump={message && at ? { id: message, createdAt: at } : null} /></>;
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      {screen}
      <IconButton icon="arrow-back" label="Back" variant="plain" onPress={goBack} />
      {failed ? <ErrorState message={chatErrorText(error)} onRetry={() => void retry()} />
        : missing ? <EmptyState icon="chatbubble-outline" title="Conversation not found" body="It may have been deleted, or you are no longer part of it." action={<Button title="Back to messages" variant="secondary" onPress={() => router.replace('/messages')} />} />
        : <RowSkeleton count={5} />}
    </View>
  );
}

type Overlay = { type: 'menu' | 'forward' | 'delete'; message: ChatMessage };

function Room({ conversation: c, jump }: { conversation: ChatConversation; jump: JumpTarget | null }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { me, client } = useChat();
  const toast = useToast();
  const attempt = useAttempt();
  const moderation = useModeration();
  const { messages: saved, query: history } = useHistory(c.id);
  const outbox = useOutbox(c.id);
  const { typing, onTyping, onStopped, clear: clearTyping } = useTyping(c.id, !c.is_blocked);
  const sheet = useSheet<Overlay>();
  const list = useRef<FlatList<ChatMessage>>(null);
  const pendingIndex = useRef<number | null>(null);
  const [mode, setMode] = useState<ComposerMode>(null);
  const [media, setMedia] = useState<{ items: ChatAttachment[]; index: number } | null>(null);
  const [target, setTarget] = useState<JumpTarget | null>(jump);
  const [flash, setFlash] = useState<string | null>(null);
  const [away, setAway] = useState(false);
  const [searchText, setSearchText] = useState<string | null>(null);
  const [hit, setHit] = useState(0);
  // Where this member had read up to on opening, for the "New messages" line. Fixed while the chat is open.
  const [readUpTo] = useState(() => (c.unread_count > 0 ? Date.parse(c.members.find((m) => m.id === me)?.last_read_at ?? '') || 0 : null));

  const title = conversationTitle(c, me);
  const other = otherMember(c, me);
  const recipient = c.type === 'group' ? title : firstName(title);
  const canWrite = !c.is_blocked && (c.type === 'group' || !!other);

  // Newest first: the list is upside down, so it opens at the latest message and keeps its place as older ones load.
  const rows = useMemo(() => {
    const sent = new Set(saved.map((m) => m.client_id));
    return [...saved, ...outbox.filter((o) => !sent.has(o.message.client_id)).map((o) => o.message)].reverse();
  }, [saved, outbox]);
  const firstUnread = useMemo(() => (readUpTo === null ? null : saved.find((m) => m.sender_id !== me && m.kind === 'text' && Date.parse(m.created_at) > readUpTo)?.id ?? null), [saved, readUpTo, me]);
  const unread = c.unread_count;

  // On screen means read. Leaving the chat, or covering it with another screen, stops that.
  useFocusEffect(useCallback(() => {
    client.setOpen(c.id);
    return () => client.setOpen(null);
  }, [client, c.id]));

  const newest = rows[0];
  const newestKey = newest?.client_id ?? newest?.id;
  const newestIsMine = newest?.sender_id === me;
  useEffect(() => {
    if (newest && !newestIsMine) clearTyping(newest.sender_id);
  }, [newest, newestIsMine, clearTyping]);
  useEffect(() => {
    if (newestKey && newestIsMine) list.current?.scrollToOffset({ offset: 0, animated: true });
  }, [newestKey, newestIsMine]);

  // ── Jumping to a message, loading back to it when needed ──────────────────
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = history;
  const onJump = useCallback((id: string, createdAt: string) => setTarget({ id, createdAt }), []);
  useEffect(() => {
    if (!target || !rows.length) return;
    const index = rows.findIndex((m) => m.id === target.id);
    if (index >= 0) {
      list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
      setFlash(target.id);
    } else if (hasNextPage && Date.parse(rows[rows.length - 1].created_at) > Date.parse(target.createdAt)) {
      if (!isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
      return;
    } else {
      toast('That message is no longer available.', 'error');
    }
    setTarget(null);
  }, [target, rows, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, toast]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(timer);
  }, [flash]);

  // ── Search inside the conversation ────────────────────────────────────────
  const searching = searchText !== null;
  const term = useDebounced((searchText ?? '').trim());
  const results = useQuery({ queryKey: chatKeys.search(me, c.id, term), queryFn: () => client.search(term, c.id), enabled: searching && term.length >= 2 });
  const hits = searching && term.length >= 2 ? results.data ?? [] : [];
  const goToHit = (i: number) => {
    const next = (i + hits.length) % hits.length;
    setHit(next);
    onJump(hits[next].id, hits[next].created_at);
  };
  const [shownFor, setShownFor] = useState('');
  if (hits.length > 0 && shownFor !== term) {
    setShownFor(term);
    setHit(0);
    setTarget({ id: hits[0].id, createdAt: hits[0].created_at });
  }

  // ── Message actions ───────────────────────────────────────────────────────
  const { open } = sheet;
  const onReact = useCallback((m: ChatMessage, emoji: string) => attempt(client.react(m, m.reactions.some((r) => r.user_id === me && r.emoji === emoji) ? null : emoji)), [attempt, client, me]);
  const onMenu = useCallback((message: ChatMessage) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    open({ type: 'menu', message });
  }, [open]);
  const onReply = useCallback((message: ChatMessage) => setMode({ type: 'reply', message }), []);
  const onOpenMedia = useCallback((items: ChatAttachment[], index: number) => setMedia({ items, index }), []);
  const nameOf = (id: string) => (id === me ? 'yourself' : firstName(c.members.find((m) => m.id === id)?.name));

  const actions = (m: ChatMessage): SheetAction[] => [
    ...(c.is_blocked ? [] : [{ label: 'Reply', icon: 'arrow-undo-outline' as const, onPress: () => sheet.closeThen(() => onReply(m)) }]),
    ...(m.content && !parseSharedPost(m.content) ? [{ label: 'Copy text', icon: 'copy-outline' as const, onPress: () => { sheet.close(); attempt(Clipboard.setStringAsync(m.content), 'Copied'); } }] : []),
    { label: 'Forward', icon: 'arrow-redo-outline', onPress: () => sheet.open({ type: 'forward', message: m }) },
    ...(isEditable(m, me) && !c.is_blocked ? [{ label: 'Edit', icon: 'pencil-outline' as const, onPress: () => sheet.closeThen(() => setMode({ type: 'edit', message: m })) }] : []),
    m.sender_id === me
      ? { label: 'Delete for everyone', icon: 'trash-outline', danger: true, onPress: () => sheet.open({ type: 'delete', message: m }) }
      : { label: 'Report message', icon: 'flag-outline', danger: true, onPress: () => sheet.closeThen(() => moderation.report({ type: 'message', id: m.id, authorId: m.sender_id, authorName: m.sender?.name })) },
  ];

  const typingLabel = typing.length ? (c.type === 'direct' ? 'Typing…' : `${typing.map(nameOf).slice(0, 2).join(', ')} ${typing.length === 1 ? 'is' : 'are'} typing…`) : '';
  const subtitle = typingLabel || (c.type === 'group' ? c.members.map((m) => (m.id === me ? 'You' : firstName(m.name))).join(', ') : c.is_blocked ? '' : lastSeenLabel(other));
  const openInfo = () => router.push({ pathname: '/conversation-info/[id]', params: { id: c.id } });

  const renderItem = ({ item: m, index }: { item: ChatMessage; index: number }) => {
    const older = rows[index + 1];
    const newer = rows[index - 1];
    const newDay = !older || dayKey(older.created_at) !== dayKey(m.created_at);
    const unreadLine = m.id === firstUnread;
    const pending = outbox.find((o) => o.message === m);
    return (
      <View>
        {newDay ? <View style={{ alignSelf: 'center', paddingHorizontal: t.space[3], paddingVertical: 4, borderRadius: t.radius.full, backgroundColor: t.c.bgSurfaceSecondary, marginVertical: t.space[3] }}><AppText variant="caption" tone="muted">{dayLabel(m.created_at)}</AppText></View> : null}
        {unreadLine ? <AppText variant="caption" tone="brand" style={{ textAlign: 'center', paddingVertical: t.space[2], fontFamily: fonts.semibold }}>New messages</AppText> : null}
        <MessageBubble
          message={m}
          conversation={c}
          first={newDay || unreadLine || !continuesGroup(older, m)}
          last={!newer || newer.id === firstUnread || !continuesGroup(m, newer)}
          status={pending ? undefined : deliveryStatus(m, c.members, me)}
          pending={pending}
          flash={flash === m.id}
          query={searching ? term : ''}
          onMenu={onMenu}
          onReact={onReact}
          onReply={onReply}
          onJump={onJump}
          onOpenMedia={onOpenMedia}
        />
      </View>
    );
  };

  const overlay = sheet.value;
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.c.bgApp }} behavior="padding">
      <View style={{ paddingTop: insets.top, borderBottomWidth: 1, borderBottomColor: t.x.hairline, backgroundColor: t.x.chrome }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingHorizontal: t.space[1] }}>
          <IconButton icon="arrow-back" label="Back" variant="plain" onPress={goBack} />
          <PressableScale onPress={openInfo} accessibilityRole="button" accessibilityLabel={`${title}${subtitle ? `, ${subtitle}` : ''}. Details`} scaleTo={1} style={{ flex: 1, minWidth: 0, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
            <ConversationAvatar conversation={c} me={me} size={40} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <AppText variant="bodyStrong" numberOfLines={1}>{title}<VerifiedBadge userId={other?.id} /></AppText>
              {subtitle ? <AppText variant="caption" tone={typingLabel ? 'brand' : other?.online ? 'success' : 'muted'} numberOfLines={1} accessibilityLiveRegion="polite">{subtitle}</AppText> : null}
            </View>
          </PressableScale>
          <IconButton icon="search" label="Search in conversation" variant="plain" onPress={() => setSearchText(searching ? null : '')} />
          <IconButton icon="information-circle-outline" label="Conversation details" variant="plain" onPress={openInfo} />
        </View>
        {searching ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: t.space[3], paddingBottom: t.space[2] }}>
            <View style={{ flex: 1 }}><SearchField autoFocus value={searchText} onChangeText={setSearchText} placeholder="Search in conversation" accessibilityLabel="Search in conversation" /></View>
            <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite" style={{ marginLeft: t.space[2] }}>{term.length < 2 ? '' : results.isFetching ? 'Searching…' : results.isError ? 'Search failed' : hits.length ? `${hit + 1} of ${hits.length}` : 'No matches'}</AppText>
            {hits.length ? <><IconButton icon="chevron-up" label="Older match" variant="plain" onPress={() => goToHit(hit + 1)} /><IconButton icon="chevron-down" label="Newer match" variant="plain" onPress={() => goToHit(hit - 1)} /></> : null}
            <IconButton icon="close" label="Close search" variant="plain" onPress={() => setSearchText(null)} />
          </View>
        ) : null}
      </View>

      <View style={{ flex: 1 }}>
        {history.isPending ? (
          <RowSkeleton count={5} />
        ) : history.isError && !saved.length ? (
          <ErrorState message={chatErrorText(history.error)} onRetry={() => void history.refetch()} />
        ) : !rows.length ? (
          <EmptyState icon="chatbubble-ellipses-outline" title={title} body={canWrite ? `Say hello to ${recipient}.` : 'No messages.'} />
        ) : (
          <FlatList
            ref={list}
            inverted
            data={rows}
            keyExtractor={(m) => m.client_id ?? m.id}
            renderItem={renderItem}
            extraData={[c, flash, firstUnread, term, searching]}
            contentContainerStyle={{ ...contentFrame, paddingHorizontal: t.space[3], paddingVertical: t.space[3] }}
            // Reading older messages is not disturbed by new ones; at the bottom the list follows them.
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            onScroll={(e) => setAway(e.nativeEvent.contentOffset.y > 320)}
            scrollEventThrottle={100}
            onEndReachedThreshold={1}
            onEndReached={() => {
              if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
            }}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              // The row is not laid out yet: go near it, then finish once more rows are measured.
              pendingIndex.current = index;
              list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
            }}
            onContentSizeChange={() => {
              const index = pendingIndex.current;
              if (index === null) return;
              pendingIndex.current = null;
              list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
            }}
            ListHeaderComponent={typingLabel ? <View style={{ alignSelf: 'flex-start', marginTop: t.space[2], paddingHorizontal: t.space[4], paddingVertical: t.space[2], borderRadius: 18, borderBottomLeftRadius: 6, backgroundColor: t.c.bgCard, borderWidth: 1, borderColor: t.x.hairline }}><AppText tone="muted">{typingLabel}</AppText></View> : undefined}
            ListFooterComponent={
              isFetchingNextPage ? <ActivityIndicator style={{ padding: t.space[4] }} color={t.x.accent} accessibilityLabel="Loading older messages" />
                : isFetchNextPageError ? <Button title="Older messages did not load. Try again" variant="ghost" onPress={() => void fetchNextPage()} /> : undefined
            }
          />
        )}
        {away ? (
          <View style={{ position: 'absolute', right: t.space[3], bottom: t.space[3] }}>
            <IconButton icon="arrow-down" label={unread ? `${unread} new messages. Go to latest` : 'Go to latest message'} onPress={() => list.current?.scrollToOffset({ offset: 0, animated: true })} />
            <Badge count={unread} style={{ position: 'absolute', top: -4, right: -4 }} />
          </View>
        ) : null}
      </View>

      {canWrite ? (
        <ChatComposer conversationId={c.id} recipient={recipient} mode={mode} onModeChange={setMode} onTyping={onTyping} onStopped={onStopped} authorName={nameOf} />
      ) : (
        <Pressable accessible={false} style={{ padding: t.space[4], paddingBottom: Math.max(insets.bottom, t.space[4]), borderTopWidth: 1, borderTopColor: t.x.hairline }}>
          <AppText variant="footnote" tone="muted" style={{ textAlign: 'center' }}>{c.is_blocked ? 'You cannot message this person because one of you has blocked the other.' : 'This person deleted their account, so you can no longer send messages here.'}</AppText>
        </Pressable>
      )}

      <Sheet {...sheet.props} title={overlay?.type === 'forward' ? 'Forward to' : overlay?.type === 'delete' ? 'Delete message?' : undefined}>
        {overlay?.type === 'menu' ? (
          <>
            {!c.is_blocked ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: t.space[4], paddingBottom: t.space[2] }}>
                {QUICK_REACTIONS.map((e) => {
                  const on = overlay.message.reactions.some((r) => r.user_id === me && r.emoji === e);
                  return (
                    <PressableScale key={e} onPress={() => { sheet.close(); onReact(overlay.message, e); }} accessibilityRole="button" accessibilityLabel={`React with ${e}`} accessibilityState={{ selected: on }} bg={on ? t.c.brandSurface : t.c.bgCard} pressedBg={t.c.bgCardHover} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
                      <AppText maxFontSizeMultiplier={1} style={{ fontSize: 27, lineHeight: 36 }}>{e}</AppText>
                    </PressableScale>
                  );
                })}
              </View>
            ) : null}
            <ActionList actions={actions(overlay.message)} />
          </>
        ) : overlay?.type === 'forward' ? (
          <ForwardList key={overlay.message.id} message={overlay.message} onClose={sheet.close} />
        ) : overlay ? (
          <Confirm body="It will be removed for everyone in this conversation. This cannot be undone." action="Delete" onConfirm={() => client.remove(overlay.message)} onClose={sheet.close} />
        ) : null}
      </Sheet>
      {media ? <MediaViewer {...media} onClose={() => setMedia(null)} /> : null}
    </KeyboardAvoidingView>
  );
}
