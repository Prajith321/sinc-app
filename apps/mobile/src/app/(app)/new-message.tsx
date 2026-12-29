import React, { useState } from 'react';
import { FlatList, KeyboardAvoidingView, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from '@react-navigation/elements';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CHAT_GROUP_MAX_MEMBERS, CHAT_GROUP_NAME_MAX, chatErrorText, type ChatPerson } from '@sinc/shared';
import { ActionRow } from '@/components/chat/Sheet';
import { PickRow, usePeople } from '@/components/chat/parts';
import { goBack } from '@/components/HeaderCancel';
import { AppText, Avatar, Button, Chip, TextField } from '@/components/ui';
import { useChat, useConversations } from '@/hooks/useChat';
import { useToast } from '@/providers/ToastProvider';
import { contentFrame, useTheme } from '@/theme';

/** Start a chat or a group, or (with `addTo`) add people to a group. */
export default function NewMessage() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const { addTo } = useLocalSearchParams<{ addTo?: string }>();
  const { client } = useChat();
  const toast = useToast();
  const { conversations } = useConversations();
  const group = conversations.find((c) => c.id === addTo);
  const { people, hint, field } = usePeople(conversations, group?.members.map((m) => m.id) ?? []);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<ChatPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const many = creating || !!addTo;
  const toggle = (p: ChatPerson) => setChosen((l) => (l.some((x) => x.id === p.id) ? l.filter((x) => x.id !== p.id) : [...l, p]));

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast(chatErrorText(e), 'error');
      setBusy(false);
    }
  };
  // Replaces this screen, so going back from the chat leads to the list.
  const openChat = (id: string) => router.replace({ pathname: '/conversation/[id]', params: { id } });
  const add = () => run(async () => {
    const added = await client.addMembers(addTo!, chosen.map((p) => p.id));
    toast(added < chosen.length ? 'Some people could not be added.' : 'Added to the group', added < chosen.length ? 'error' : 'success');
    goBack();
  });

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: addTo ? 'Add people' : creating ? 'New group' : 'New message' }} />
      <View style={{ ...contentFrame, padding: t.space[4], gap: t.space[3] }}>
        {creating ? <TextField label="Group name" value={name} onChangeText={setName} maxLength={CHAT_GROUP_NAME_MAX} /> : null}
        {addTo ? <AppText variant="footnote" tone="muted">New members can see earlier messages in this group.</AppText> : null}
        {field}
        {chosen.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>{chosen.map((p) => <Chip key={p.id} label={p.name ?? 'Member'} icon="close" onPress={() => toggle(p)} />)}</View> : null}
      </View>
      <FlatList
        data={people}
        keyExtractor={(p) => p.id}
        extraData={chosen}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...contentFrame, paddingBottom: many ? t.space[4] : insets.bottom + t.space[4] }}
        ListHeaderComponent={many ? undefined : <ActionRow label={`New group, up to ${CHAT_GROUP_MAX_MEMBERS} people`} icon="people-outline" onPress={() => setCreating(true)} />}
        renderItem={({ item: p }) => (
          <PickRow
            avatar={<Avatar uri={p.avatar_url} name={p.name} size={44} />}
            title={p.name || p.username || 'Member'}
            userId={p.id}
            subtitle={p.username ? `@${p.username}` : undefined}
            selected={many ? chosen.some((x) => x.id === p.id) : undefined}
            icon={many ? 'ellipse-outline' : undefined}
            onPress={() => (many ? toggle(p) : void run(async () => openChat(await client.openDirect(p.id))))}
          />
        )}
        ListEmptyComponent={<AppText variant="footnote" tone="muted" accessibilityLiveRegion="polite" style={{ padding: t.space[4] }}>{hint}</AppText>}
      />
      {many ? (
        <View style={{ ...contentFrame, padding: t.space[4], paddingBottom: Math.max(insets.bottom, t.space[4]), borderTopWidth: 1, borderTopColor: t.x.hairline }}>
          {addTo ? <Button title="Add" loading={busy} disabled={!chosen.length} onPress={() => void add()} />
            : <Button title="Create group" loading={busy} disabled={!name.trim() || !chosen.length} onPress={() => void run(async () => openChat(await client.createGroup(name, chosen.map((p) => p.id))))} />}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
