'use client';

import { createContext, useContext } from 'react';
import type { ChatClient } from '@sinc/shared';

export interface ChatContextValue {
  me: string;
  client: ChatClient<File>;
  openConversation: (id: string | null) => void;
  openProfile: (user: { id: string }) => void;
  openPost: (postId: string) => void;
}

export const ChatContext = createContext<ChatContextValue | null>(null);

export function useChatContext(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChatContext must be used inside the messages page');
  return ctx;
}
