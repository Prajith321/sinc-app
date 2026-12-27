'use client';

import React from 'react';
import { Users } from 'lucide-react';
import { conversationTitle, initials, otherMember, type ChatConversation } from '@sinc/shared';

interface Props {
  name: string;
  url?: string | null;
  size?: number;
  online?: boolean;
  group?: boolean;
}

/** Decorative: the name is always written next to it. */
export default function ChatAvatar({ name, url, size = 48, online, group }: Props) {
  return (
    <span className="chat-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden="true">
      {url ? <img src={url} alt="" loading="lazy" draggable={false} /> : group ? <Users size={Math.round(size * 0.44)} /> : <span>{initials(name)}</span>}
      {online && <span className="chat-avatar-online" />}
    </span>
  );
}

export function ConversationAvatar({ conversation, me, size }: { conversation: ChatConversation; me: string; size?: number }) {
  const other = otherMember(conversation, me);
  return (
    <ChatAvatar name={conversationTitle(conversation, me)} url={other?.avatar_url} online={other?.online && !conversation.is_blocked} group={conversation.type === 'group'} size={size} />
  );
}
