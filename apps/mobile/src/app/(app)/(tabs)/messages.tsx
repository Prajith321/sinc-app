import React, { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import {
  chatErrorText, chatKeys, conversationPreview, conversationTitle, deliveryStatus, isMuted, isUnread, listTime, messageText, otherMember, searchSnippet,
  type ChatConversation, type ChatMessage, type ChatPerson,
} from '@sinc/shared';
import { ConversationAvatar, deleteChatBody, Highlight, matchesTitle, statusLabel, Ticks } from '@/components/chat/parts';
import { ActionList, Confirm, Sheet, useSheet } from '@/components/chat/Sheet';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useTabBarSpace } from '@/components/TabBar';
import { SearchField } from '@/components/SearchField';
import { AppText, Avatar, Button, Chip, EmptyState, ErrorState, IconButton, PressableScale, RowSkeleton } from '@/components/ui';
import { useAttempt, useChat, useConnection, useConversations, useConversationSettings, useDebounced } from '@/hooks/useChat';
import { contentFrame, fonts, useTheme } from '@/theme';
import { VerifiedBadge } from '@/components/VerifiedBadge';

type Filter = 'all' | 'unread' | 'groups' | 'archived';
const FILTERS: { id: Filter; label: string; empty: string }[] = [
  { id: 'all', label: 'All', empty: 'No conversations yet' },
  { id: 'unread', label: 'Unread', empty: 'You are all caught up' },
  { id: 'groups', label: 'Groups', empty: 'You are not in any groups yet' },
  { id: 'archived', label: 'Archived', empty: 'Nothing archived' },
];

type Item =
  | { type: 'heading'; key: string; title: string }
  | { type: 'chat'; key: string; chat: ChatConversation }
  | { type: 'hit'; key: string; hit: ChatMessage }
  | { type: 'person'; key: string; person: ChatPerson };

const openChat = (id: string, jump?: ChatMessage) => router.push({ pathname: '/conversation/[id]', params: { id, ...(jump ? { message: jump.id, at: jump.created_at } : {}) } });

function Line({ avatar, title, time, below, end, unread, label, onPress, onLongPress }: { avatar: React.ReactNode; title: React.ReactNode; time?: string; below: React.ReactNode; end?: React.ReactNode; unread?: boolean; label: string; onPress: () => void; onLongPress?: () => void }) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={onLongPress ? 'Long press for options' : undefined}
      accessibilityActions={onLongPress ? [{ name: 'options', label: 'Conversation options' }] : undefined}
      onAccessibilityAction={onLongPress}
      pressedBg={t.c.bgCardHover}
      scaleTo={1}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], minHeight: 72, paddingHorizontal: t.space[4], paddingVertical: t.space[2] }}
    >
      {avatar}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.space[2] }}>
          <AppText variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>{title}</AppText>
          {time ? <AppText variant="caption" tone={unread ? 'brand' : 'muted'}>{time}</AppText> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[1] }}>
          <AppText variant="footnote" tone={unread ? 'primary' : 'secondary'} numberOfLines={1} style={{ flex: 1, ...(unread ? { fontFamily: fonts.semibold } : null) }}>{below}</AppText>
          {end}
        </View>
      </View>
    </PressableScale>
  );
}

const ChatLine = memo(function ChatLine({ chat: c, me, query, onMenu }: { chat: ChatConversation; me: string; query: string; onMenu: (c: ChatConversation) => void }) {
  const t = useTheme();
  const title = conversationTitle(c, me);
  const unread = isUnread(c);
  const muted = isMuted(c);
  const status = c.last_message && !c.last_message.deleted_at ? deliveryStatus(c.last_message, c.members, me) : undefined;
  const preview = conversationPreview(c, me);
  const time = c.last_message ? listTime(c.updated_at) : undefined;
  return (
    <Line
      avatar={<ConversationAvatar conversation={c} me={me} size={52} />}
      title={<><Highlight text={title} query={query} /><VerifiedBadge userId={otherMember(c, me)?.id} /></>}
      time={time}
      unread={unread}
      below={preview}
      label={[title, otherMember(c, me)?.online ? 'online' : '', unread ? (c.unread_count ? `${c.unread_count} unread` : 'marked unread') : '', preview, statusLabel(status), time, muted ? 'muted' : '', c.pinned_at ? 'pinned' : ''].filter(Boolean).join(', ')}
      end={
        <>
          {status ? <Ticks status={status} color={t.c.textMuted} readColor={t.x.accent} /> : null}
          {muted ? <Ionicons name="notifications-off" size={14} color={t.c.textMuted} /> : null}
          {c.pinned_at ? <Ionicons name="pin" size={14} color={t.c.textMuted} /> : null}
          {unread ? (
            <View style={{ minWidth: c.unread_count ? 20 : 12, height: c.unread_count ? 20 : 12, paddingHorizontal: c.unread_count ? 6 : 0, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: muted ? t.c.textMuted : t.c.brand }}>
              {c.unread_count ? <AppText variant="caption" maxFontSizeMultiplier={1} style={{ color: muted ? t.c.bgApp : t.c.textOnBrand, fontFamily: fonts.bold }}>{c.unread_count > 99 ? '99+' : c.unread_count}</AppText> : null}
            </View>
          ) : null}
        </>
      }
      onPress={() => openChat(c.id)}
      onLongPress={() => onMenu(c)}
    />
  );
});

export default function Messages() {
  const t = useTheme();
  const barSpace = useTabBarSpace();
  const { me, client } = useChat();
  const { query: list, conversations } = useConversations();
  const connection = useConnection();
  const update = useConversationSettings();
  const attempt = useAttempt();
  const [filter, setFilter] = useState<Filter>('all');
  const [text, setText] = useState('');
  const [pulling, setPulling] = useState(false);
  const sheet = useSheet<{ type: 'menu' | 'delete'; chat: ChatConversation }>();
  const query = useDebounced(text.trim());
  const searching = text.trim().length > 0;

  const hits = useQuery({ queryKey: chatKeys.search(me, 'all', query), queryFn: () => client.search(query), enabled: query.length >= 2 });
  const people = useQuery({ queryKey: chatKeys.people(me, query), queryFn: () => client.searchPeople(query), enabled: query.length >= 2 });
  const waiting = searching && (query !== text.trim() || hits.isFetching || people.isFetching);

  const items = useMemo<Item[]>(() => {
    const chat = (c: ChatConversation): Item => ({ type: 'chat', key: c.id, chat: c });
    if (!searching) return conversations.filter((c) => (filter === 'archived' ? !!c.archived_at : !c.archived_at && (filter === 'all' || (filter === 'unread' ? isUnread(c) : c.type === 'group')))).map(chat);
    const known = new Set(conversations.map((c) => otherMember(c, me)?.id));
    const section = (title: string, rows: Item[]): Item[] => (rows.length ? [{ type: 'heading', key: title, title }, ...rows] : []);
    const term = text.trim().toLowerCase();
    return [
      ...section('Chats', conversations.filter((c) => matchesTitle(c, me, text) || c.members.some((m) => m.id !== me && m.username?.toLowerCase().includes(term))).map(chat)),
      ...section('Messages', (hits.data ?? []).map((hit) => ({ type: 'hit', key: hit.id, hit }))),
      ...section('People on SINC', (people.data ?? []).filter((p) => !known.has(p.id)).map((person) => ({ type: 'person', key: person.id, person }))),
    ];
  }, [conversations, filter, searching, text, me, hits.data, people.data]);

  const { open } = sheet;
  const onMenu = useCallback((chat: ChatConversation) => open({ type: 'menu', chat }), [open]);
  const refresh = () => {
    setPulling(true);
    void list.refetch().finally(() => setPulling(false));
  };

  const renderItem = ({ item }: { item: Item }) => {
    if (item.type === 'heading') return <AppText variant="footnote" tone="muted" accessibilityRole="header" style={{ paddingHorizontal: t.space[4], paddingTop: t.space[4], paddingBottom: t.space[1], fontFamily: fonts.semibold }}>{item.title}</AppText>;
    if (item.type === 'chat') return <ChatLine chat={item.chat} me={me} query={searching ? text : ''} onMenu={onMenu} />;
    if (item.type === 'person') {
      const p = item.person;
      return <Line avatar={<Avatar uri={p.avatar_url} name={p.name} size={44} />} title={<><Highlight text={p.name || p.username || 'Member'} query={query} /><VerifiedBadge userId={p.id} /></>} below={`@${p.username}`} label={`Message ${p.name}, @${p.username}`} onPress={() => attempt(client.openDirect(p.id).then((id) => openChat(id)))} />;
    }
    const c = conversations.find((x) => x.id === item.hit.conversation_id);
    const title = c ? conversationTitle(c, me) : item.hit.sender?.name ?? 'Conversation';
    const line = messageText(item.hit);
    return (
      <Line
        avatar={c ? <ConversationAvatar conversation={c} me={me} size={44} /> : <Avatar uri={item.hit.sender?.avatar_url} name={item.hit.sender?.name} size={44} />}
        title={<>{title}<VerifiedBadge userId={c ? otherMember(c, me)?.id : item.hit.sender_id} /></>}
        time={listTime(item.hit.created_at)}
        below={<>{item.hit.sender_id === me ? 'You: ' : ''}<Highlight text={searchSnippet(line, query)} query={query} /></>}
        label={`Message in ${title}: ${line}`}
        onPress={() => openChat(item.hit.conversation_id, item.hit)}
      />
    );
  };

  const menu = sheet.value;
  const c = menu?.chat;
  const act = (patch: Parameters<typeof update>[1], done?: string) => () => {
    sheet.close();
    if (c) update(c, patch, done);
  };
  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title="Messages" right={<IconButton icon="create-outline" label="New message" onPress={() => router.push('/new-message')} />}>
        <View style={{ paddingHorizontal: t.space[4], paddingBottom: t.space[2] }}>
          <SearchField value={text} onChangeText={setText} placeholder="Search people and messages" accessibilityLabel="Search people and messages" />
        </View>
        {!searching ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space[2], paddingHorizontal: t.space[4], paddingBottom: t.space[2] }}>
            {FILTERS.filter((f) => f.id !== 'archived' || filter === 'archived' || conversations.some((x) => x.archived_at)).map((f) => <Chip key={f.id} label={f.label} selected={filter === f.id} onPress={() => setFilter(f.id)} />)}
          </ScrollView>
        ) : null}
        {connection === 'offline' ? <AppText variant="footnote" tone="muted" accessibilityLiveRegion="polite" style={{ paddingHorizontal: t.space[4], paddingBottom: t.space[2] }}>Reconnecting. New messages will appear when you are back online.</AppText> : null}
      </ScreenHeader>
      {list.isPending ? (
        <RowSkeleton />
      ) : list.isError && !list.data ? (
        <ErrorState message={chatErrorText(list.error)} onRetry={() => void list.refetch()} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => `${i.type}-${i.key}`}
          renderItem={renderItem}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={refresh} tintColor={t.c.brandBright} />}
          contentContainerStyle={{ ...contentFrame, flexGrow: 1, paddingBottom: barSpace }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          ListFooterComponent={
            searching && (waiting || hits.isError || people.isError) ? <AppText variant="footnote" tone="muted" accessibilityLiveRegion="polite" style={{ padding: t.space[4] }}>{waiting ? 'Searching…' : chatErrorText(hits.error ?? people.error)}</AppText> : undefined
          }
          ListEmptyComponent={
            searching ? (
              waiting || hits.isError || people.isError ? undefined : <EmptyState icon="search-outline" title="Nothing found" body={`No people, chats or messages match “${text.trim()}”.`} action={<Button title="Clear search" variant="secondary" icon="close" onPress={() => setText('')} />} />
            ) : (
              <EmptyState
                icon="chatbubbles-outline"
                title={FILTERS.find((f) => f.id === filter)!.empty}
                body={filter === 'all' ? 'Messages are private to the people in the conversation.' : undefined}
                action={filter === 'all' ? <Button title="Start a conversation" icon="create-outline" onPress={() => router.push('/new-message')} /> : undefined}
              />
            )
          }
        />
      )}
      <Sheet {...sheet.props} title={menu?.type === 'delete' ? 'Delete chat?' : c ? conversationTitle(c, me) : undefined}>
        {c && menu.type === 'menu' ? (
          <ActionList actions={[
            isUnread(c)
              ? { label: 'Mark as read', icon: 'mail-open-outline', onPress: () => { sheet.close(); void client.markRead(c.id); } }
              : { label: 'Mark as unread', icon: 'mail-unread-outline', onPress: act({ marked_unread: true }) },
            c.pinned_at ? { label: 'Unpin', icon: 'pin-outline', onPress: act({ pinned_at: null }) } : { label: 'Pin to top', icon: 'pin-outline', onPress: act({ pinned_at: new Date().toISOString() }) },
            isMuted(c) ? { label: 'Unmute', icon: 'notifications-outline', onPress: act({ muted_until: null }) } : { label: 'Mute', icon: 'notifications-off-outline', onPress: act({ muted_until: 'infinity' }, 'Notifications muted') },
            c.archived_at ? { label: 'Unarchive', icon: 'archive-outline', onPress: act({ archived_at: null }) } : { label: 'Archive', icon: 'archive-outline', onPress: act({ archived_at: new Date().toISOString() }, 'Conversation archived') },
            { label: 'Delete chat', icon: 'trash-outline', danger: true, onPress: () => sheet.open({ type: 'delete', chat: c }) },
          ]} />
        ) : c ? (
          <Confirm body={deleteChatBody(c, me)} action="Delete chat" onConfirm={() => client.clearConversation(c.id)} onClose={sheet.close} />
        ) : null}
      </Sheet>
    </View>
  );
}
