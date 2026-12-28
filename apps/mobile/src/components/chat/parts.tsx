import React, { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { chatErrorText, chatKeys, conversationTitle, otherMember, splitMatches, type ChatConversation, type ChatPerson, type DeliveryStatus } from '@sinc/shared';
import { SearchField } from '@/components/SearchField';
import { AppText, Avatar, PressableScale, type IconName } from '@/components/ui';
import { useChat, useDebounced } from '@/hooks/useChat';
import { fonts, useTheme } from '@/theme';
import { VerifiedBadge } from '@/components/VerifiedBadge';

/** A person's picture with an online dot, or the group picture. */
export function ConversationAvatar({ conversation: c, me, size }: { conversation: ChatConversation; me: string; size: number }) {
  const t = useTheme();
  if (c.type === 'group') {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: t.c.brandSurface }}>
        <Ionicons name="people" size={size * 0.48} color={t.x.accent} />
      </View>
    );
  }
  const other = otherMember(c, me);
  const dot = Math.min(18, Math.max(11, size * 0.25));
  return (
    <View style={{ width: size, height: size }}>
      <Avatar uri={other?.avatar_url} name={other?.name} size={size} />
      {other?.online && !c.is_blocked ? <View style={{ position: 'absolute', right: -1, bottom: -1, width: dot, height: dot, borderRadius: dot / 2, backgroundColor: t.c.success, borderWidth: 2, borderColor: t.c.bgApp }} /> : null}
    </View>
  );
}

const STATUS_LABEL: Record<DeliveryStatus, string> = { sent: 'Sent', delivered: 'Delivered', read: 'Read' };
export const statusLabel = (s: DeliveryStatus | undefined) => (s ? STATUS_LABEL[s] : '');

export function Ticks({ status, color, readColor }: { status: DeliveryStatus; color: string; readColor: string }) {
  return <Ionicons name={status === 'sent' ? 'checkmark' : 'checkmark-done'} size={15} color={status === 'read' ? readColor : color} />;
}

/** Text with the searched words marked. Use inside AppText. */
export function Highlight({ text, query, color }: { text: string; query: string; color?: string }) {
  const t = useTheme();
  return <>{splitMatches(text, query).map((p, i) => (p.type === 'match' ? <AppText key={i} style={{ fontFamily: fonts.bold, color: color ?? t.x.accent, fontSize: undefined, lineHeight: undefined }}>{p.value}</AppText> : p.value))}</>;
}

/** A row with a picture, a name, a line below and an optional mark at the end. */
export function PickRow({ avatar, title, userId, subtitle, selected, icon, onPress, label }: { avatar: React.ReactNode; title: string; userId?: string; subtitle?: string; selected?: boolean; icon?: IconName; onPress: () => void; label?: string }) {
  const t = useTheme();
  const mark: IconName | undefined = selected ? 'checkmark-circle' : icon;
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label ?? [title, subtitle].filter(Boolean).join(', ')}
      accessibilityState={selected === undefined ? undefined : { selected }}
      pressedBg={t.c.bgCardHover}
      scaleTo={1}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], minHeight: 60, paddingHorizontal: t.space[4], paddingVertical: t.space[2] }}
    >
      {avatar}
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText variant="bodyStrong" numberOfLines={1}>{title}<VerifiedBadge userId={userId} /></AppText>
        {subtitle ? <AppText variant="footnote" tone="muted" numberOfLines={1}>{subtitle}</AppText> : null}
      </View>
      {mark ? <Ionicons name={mark} size={22} color={selected ? t.x.accent : t.c.textMuted} /> : null}
    </PressableScale>
  );
}

/** Search state for choosing people: those you already chat with first, then anyone on SINC once you type. */
export function usePeople(conversations: ChatConversation[], exclude: string[]) {
  const { me, client } = useChat();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim());
  const search = useQuery({ queryKey: chatKeys.people(me, query), queryFn: () => client.searchPeople(query), enabled: query.length > 0 });
  const recent = conversations.map((c) => otherMember(c, me)).filter((p) => !!p);
  const people: ChatPerson[] = (query ? search.data ?? [] : recent).filter((p) => !exclude.includes(p.id));
  const hint = search.isFetching || text.trim() !== query ? 'Searching…' : search.isError ? chatErrorText(search.error) : query ? `No one found for “${query}”.` : 'Search for someone by name or username.';
  return { people, hint, field: <SearchField value={text} onChangeText={setText} placeholder="Search by name or username" accessibilityLabel="Search by name or username" /> };
}

export const matchesTitle = (c: ChatConversation, me: string, text: string) => conversationTitle(c, me).toLowerCase().includes(text.trim().toLowerCase());

export const deleteChatBody = (c: ChatConversation, me: string) =>
  `Your copy of the messages with ${conversationTitle(c, me)} will be removed and cannot be restored. Other people keep theirs.${c.type === 'group' ? ' You stay in the group and will see new messages.' : ''}`;
