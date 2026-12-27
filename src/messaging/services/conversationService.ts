import { chatErrorText } from '@sinc/shared';
import { getChatClient } from './chatClient';

export interface OpenedConversation {
  id: string;
  isConversation: true;
}

/** Finds or starts the direct chat with a member. The database enforces blocks. */
export async function getOrCreateDirectConversation(
  currentUserId: string,
  targetUserId: string,
): Promise<{ id: string; isConversation: true; error?: undefined } | { id?: undefined; error: string }> {
  try {
    return { id: await getChatClient(currentUserId).openDirect(targetUserId), isConversation: true };
  } catch (e) {
    console.error('[messaging] could not open the conversation:', e);
    return { error: chatErrorText(e) };
  }
}
