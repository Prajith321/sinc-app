import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  attachmentKind, CHAT_GROUP_NAME_MAX, chatErrorText, chatKeys, conversationTitle, dayLabel, isMuted, lastSeenLabel, otherMember, splitLinks,
  type ChatAttachment, type ChatConversation, type ChatMember, type SharedKind,
} from '@sinc/shared';
import { FileRow, MediaThumb, MediaViewer, useOpenFile } from '@/components/chat/Media';
import { ConversationAvatar, deleteChatBody, PickRow } from '@/components/chat/parts';
import { ActionList, ActionRow, Confirm, Sheet, useSheet } from '@/components/chat/Sheet';
import { AppText, Avatar, Button, EmptyState, ErrorState, ListGroup, ListRow, RowSkeleton, SegmentedControl, TextField } from '@/components/ui';
import { useAttempt, useChat, useConversation, useConversationSettings } from '@/hooks/useChat';
import { useModeration } from '@/providers/ModerationProvider';
import { contentFrame, useTheme } from '@/theme';
import { VerifiedBadge } from '@/components/VerifiedBadge';

const KINDS: { value: SharedKind; label: string; empty: string }[] = [
  { value: 'media', label: 'Media', empty: 'Photos and videos you share appear here.' },
  { value: 'files', label: 'Files', empty: 'Files you share appear here.' },
  { value: 'links', label: 'Links', empty: 'Links you share appear here.' },
];

function SharedItems({ conversationId }: { conversationId: string }) {
  const t = useTheme();
  const { me, client } = useChat();
  const openFile = useOpenFile();
  const { width } = useWindowDimensions();
  const [kind, setKind] = useState<SharedKind>('media');
  const [viewing, setViewing] = useState<number | null>(null);
  const query = useInfiniteQuery({
    queryKey: chatKeys.shared(me, conversationId, kind),
    queryFn: ({ pageParam }) => client.sharedItems(conversationId, kind, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.length < 60 ? undefined : last[last.length - 1].created_at),
    staleTime: 0,
  });
  const messages = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  const attachments: ChatAttachment[] = messages.flatMap((m) => m.attachments).filter((a) => (attachmentKind(a.mime) === 'file') === (kind === 'files'));
  const links = messages.flatMap((m) => splitLinks(m.content).filter((p) => p.type === 'link').map((p) => ({ url: p.value, at: m.created_at, key: `${m.id}-${p.value}` })));
  const count = kind === 'links' ? links.length : attachments.length;
  const side = (Math.min(width, contentFrame.maxWidth) - t.space[4] * 2 - 8) / 3;
  return (
    <View style={{ gap: t.space[3] }}>
      <SegmentedControl options={KINDS} value={kind} onChange={setKind} accessibilityLabel="Shared in this conversation" />
      {query.isPending ? <ActivityIndicator color={t.x.accent} /> : query.isError ? <AppText variant="footnote" tone="danger">{chatErrorText(query.error)}</AppText> : !count && !query.hasNextPage ? <AppText variant="footnote" tone="muted">{KINDS.find((k) => k.value === kind)!.empty}</AppText> : null}
      {kind === 'media' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>{attachments.map((a, i) => <MediaThumb key={a.path} attachment={a} width={side} height={side} radius={10} onPress={() => setViewing(i)} />)}</View> : null}
      {kind === 'files' ? attachments.map((a) => <FileRow key={a.path} attachment={a} onPress={() => openFile(a)} />) : null}
      {kind === 'links' && links.length ? <ListGroup>{links.map((l) => <ListRow key={l.key} icon="link" title={l.url.replace(/^https?:\/\/(www\.)?/, '')} subtitle={dayLabel(l.at)} accessory="external" onPress={() => void Linking.openURL(l.url)} />)}</ListGroup> : null}
      {query.hasNextPage ? <Button title="Show more" variant="secondary" loading={query.isFetchingNextPage} onPress={() => void query.fetchNextPage()} /> : null}
      {viewing !== null ? <MediaViewer items={attachments} index={viewing} onClose={() => setViewing(null)} /> : null}
    </View>
  );
}

function RenameForm({ conversation: c, onClose }: { conversation: ChatConversation; onClose: () => void }) {
  const t = useTheme();
  const { client } = useChat();
  const [name, setName] = useState(c.name ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (name.trim() !== c.name) await client.renameGroup(c.id, name);
      onClose();
    } catch (e) {
      setError(chatErrorText(e));
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: t.space[3] }}>
      <TextField label="Group name" value={name} maxLength={CHAT_GROUP_NAME_MAX} autoFocus onChangeText={setName} error={error || undefined} />
      <View style={{ flexDirection: 'row', gap: t.space[2] }}>
        <Button title="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
        <Button title="Save" loading={busy} disabled={!name.trim()} onPress={() => void save()} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

type Overlay = { type: 'mute' | 'leave' | 'delete' } | { type: 'member' | 'remove'; member: ChatMember };
const TITLES = { mute: 'Mute notifications', leave: 'Leave group?', delete: 'Delete chat?' };

export default function ConversationInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { conversation, failed, error, missing, retry } = useConversation(id);
  if (conversation) return <Details conversation={conversation} />;
  if (failed) return <ErrorState message={chatErrorText(error)} onRetry={() => void retry()} />;
  return missing ? <EmptyState icon="chatbubble-outline" title="Conversation not found" body="It may have been deleted, or you are no longer part of it." /> : <RowSkeleton count={4} />;
}

function Details({ conversation: c }: { conversation: ChatConversation }) {
  const t = useTheme();
  const { me, client } = useChat();
  const update = useConversationSettings();
  const attempt = useAttempt();
  const moderation = useModeration();
  const sheet = useSheet<Overlay>();
  const [renaming, setRenaming] = useState(false);
  const title = conversationTitle(c, me);
  const other = otherMember(c, me);
  const admin = c.my_role === 'admin';
  const muted = isMuted(c);
  const mute = (until: string) => () => {
    sheet.close();
    update(c, { muted_until: until }, 'Notifications muted');
  };
  const hours = (n: number) => new Date(Date.now() + n * 3600_000).toISOString();
  const leaveChat = () => router.dismissTo('/messages');
  const o = sheet.value;

  return (
    <ScrollView contentContainerStyle={{ ...contentFrame, padding: t.space[4], gap: t.space[5], paddingBottom: t.space[8] }} keyboardShouldPersistTaps="handled">
      <View style={{ alignItems: 'center', gap: t.space[1] }}>
        <ConversationAvatar conversation={c} me={me} size={92} />
        <AppText variant="title2" accessibilityRole="header" style={{ textAlign: 'center', marginTop: t.space[2] }}>{title}<VerifiedBadge userId={other?.id} size={20} /></AppText>
        {other?.username ? <AppText variant="footnote" tone="muted">@{other.username}</AppText> : null}
        {other?.headline ? <AppText variant="footnote" tone="secondary" style={{ textAlign: 'center' }}>{other.headline}</AppText> : null}
        {other && !c.is_blocked ? <AppText variant="footnote" tone={other.online ? 'success' : 'muted'}>{lastSeenLabel(other)}</AppText> : null}
        {c.type === 'group' ? <AppText variant="footnote" tone="muted">{c.members.length} people</AppText> : null}
      </View>
      {renaming ? <RenameForm conversation={c} onClose={() => setRenaming(false)} /> : null}

      <ListGroup>
        {other ? <ListRow icon="person-outline" title="View profile" onPress={() => router.push({ pathname: '/user/[id]', params: { id: other.id } })} /> : null}
        {c.type === 'group' && admin && !renaming ? <ListRow icon="pencil-outline" title="Rename group" accessory="none" onPress={() => setRenaming(true)} /> : null}
        <ListRow icon={muted ? 'notifications-outline' : 'notifications-off-outline'} title={muted ? 'Unmute notifications' : 'Mute notifications'} accessory="none" onPress={() => (muted ? update(c, { muted_until: null }) : sheet.open({ type: 'mute' }))} />
        <ListRow icon="pin-outline" title={c.pinned_at ? 'Unpin' : 'Pin to top'} accessory="none" onPress={() => update(c, { pinned_at: c.pinned_at ? null : new Date().toISOString() })} />
        <ListRow icon="archive-outline" title={c.archived_at ? 'Unarchive' : 'Archive'} accessory="none" onPress={() => update(c, { archived_at: c.archived_at ? null : new Date().toISOString() }, c.archived_at ? undefined : 'Conversation archived')} />
      </ListGroup>

      {c.type === 'group' ? (
        <View>
          <AppText variant="title3" accessibilityRole="header" style={{ marginBottom: t.space[1] }}>Members</AppText>
          <View style={{ marginHorizontal: -t.space[4] }}>
            {admin ? <ActionRow label="Add people" icon="person-add-outline" onPress={() => router.push({ pathname: '/new-message', params: { addTo: c.id } })} /> : null}
            {c.members.map((m) => {
              const manage = admin && m.id !== me;
              return <PickRow key={m.id} avatar={<Avatar uri={m.avatar_url} name={m.name} size={42} />} title={m.id === me ? 'You' : m.name ?? 'Member'} userId={m.id} subtitle={m.role === 'admin' ? 'Admin' : undefined} icon={manage ? 'ellipsis-horizontal' : undefined} label={`${m.id === me ? 'You' : m.name}${m.role === 'admin' ? ', admin' : ''}${manage ? '. Options' : ''}`} onPress={() => (manage ? sheet.open({ type: 'member', member: m }) : router.push({ pathname: '/user/[id]', params: { id: m.id } }))} />;
            })}
          </View>
        </View>
      ) : null}

      <SharedItems conversationId={c.id} />

      <ListGroup>
        {c.type === 'group' ? <ListRow icon="exit-outline" title="Leave group" destructive accessory="none" onPress={() => sheet.open({ type: 'leave' })} /> : null}
        {other && !c.is_blocked ? <ListRow icon="ban-outline" title={`Block ${title}`} destructive accessory="none" onPress={() => moderation.block(other.id, other.name)} /> : null}
        {other ? <ListRow icon="flag-outline" title={`Report ${title}`} destructive accessory="none" onPress={() => moderation.report({ type: 'profile', id: other.id, authorId: other.id, authorName: other.name })} /> : null}
        <ListRow icon="trash-outline" title="Delete chat" destructive accessory="none" onPress={() => sheet.open({ type: 'delete' })} />
      </ListGroup>

      <Sheet {...sheet.props} title={!o ? undefined : 'member' in o ? (o.type === 'remove' ? `Remove ${o.member.name}?` : o.member.name ?? 'Member') : TITLES[o.type]}>
        {o?.type === 'mute' ? (
          <ActionList actions={[
            { label: 'For 1 hour', icon: 'time-outline', onPress: mute(hours(1)) },
            { label: 'For 8 hours', icon: 'time-outline', onPress: mute(hours(8)) },
            { label: 'For 1 week', icon: 'calendar-outline', onPress: mute(hours(168)) },
            { label: 'Until I turn it back on', icon: 'notifications-off-outline', onPress: mute('infinity') },
          ]} />
        ) : o?.type === 'member' ? (
          <ActionList actions={[
            { label: 'View profile', icon: 'person-outline', onPress: () => sheet.closeThen(() => router.push({ pathname: '/user/[id]', params: { id: o.member.id } })) },
            { label: o.member.role === 'admin' ? 'Remove as admin' : 'Make admin', icon: 'shield-checkmark-outline', onPress: () => { sheet.close(); attempt(client.setAdmin(c.id, o.member, o.member.role !== 'admin')); } },
            { label: 'Remove from group', icon: 'person-remove-outline', danger: true, onPress: () => sheet.open({ type: 'remove', member: o.member }) },
          ]} />
        ) : o?.type === 'remove' ? (
          <Confirm body="They will no longer see this group." action="Remove" onConfirm={() => client.removeMember(c.id, o.member.id)} onClose={sheet.close} />
        ) : o?.type === 'leave' ? (
          <Confirm body={`You will stop getting messages from ${title}. An admin can add you again.`} action="Leave group" onConfirm={() => client.removeMember(c.id, me).then(leaveChat)} onClose={sheet.close} />
        ) : o ? (
          <Confirm body={deleteChatBody(c, me)} action="Delete chat" onConfirm={() => client.clearConversation(c.id).then(leaveChat)} onClose={sheet.close} />
        ) : null}
      </Sheet>
    </ScrollView>
  );
}
