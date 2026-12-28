import React, { useState } from 'react';
import { FlatList, View } from 'react-native';
import { chatErrorText, conversationTitle, otherMember, type ChatMessage } from '@sinc/shared';
import { SearchField } from '@/components/SearchField';
import { AppText, Button } from '@/components/ui';
import { useChat, useConversations } from '@/hooks/useChat';
import { useToast } from '@/providers/ToastProvider';
import { useTheme } from '@/theme';
import { ConversationAvatar, matchesTitle, PickRow } from './parts';

/** Choose chats to send a message on to. Goes inside a Sheet. */
export function ForwardList({ message, onClose }: { message: ChatMessage; onClose: () => void }) {
  const t = useTheme();
  const { me, client } = useChat();
  const toast = useToast();
  const { conversations } = useConversations();
  const [text, setText] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await client.forward(message, ids);
      toast(ids.length === 1 ? 'Message forwarded' : `Forwarded to ${ids.length} chats`);
      onClose();
    } catch (e) {
      toast(chatErrorText(e), 'error');
      setBusy(false);
    }
  };
  return (
    <>
      <View style={{ paddingHorizontal: t.space[4], paddingBottom: t.space[2] }}>
        <SearchField value={text} onChangeText={setText} placeholder="Search chats" accessibilityLabel="Search chats" />
      </View>
      <FlatList
        style={{ flexGrow: 0, flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
        data={conversations.filter((c) => !c.is_blocked && matchesTitle(c, me, text))}
        keyExtractor={(c) => c.id}
        extraData={ids}
        renderItem={({ item: c }) => {
          const on = ids.includes(c.id);
          return <PickRow avatar={<ConversationAvatar conversation={c} me={me} size={42} />} title={conversationTitle(c, me)} userId={otherMember(c, me)?.id} subtitle={c.type === 'group' ? `${c.members.length} people` : undefined} selected={on} icon="ellipse-outline" onPress={() => setIds(on ? ids.filter((x) => x !== c.id) : [...ids, c.id])} />;
        }}
        ListEmptyComponent={<AppText tone="muted" style={{ padding: t.space[4] }}>No chats match.</AppText>}
      />
      <View style={{ paddingHorizontal: t.space[4], paddingTop: t.space[3] }}>
        <Button title="Forward" loading={busy} disabled={!ids.length} onPress={() => void send()} />
      </View>
    </>
  );
}
