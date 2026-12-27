import { ChatClient, messageNotifications, CHAT_BUCKET, type ChatCache } from '@sinc/shared';
import { supabase } from '@/lib/supabase';
import { uploadFile } from '@/lib/upload';
import { queryClient } from '@/providers/QueryProvider';

const cache: ChatCache = {
  read: (key) => queryClient.getQueryData(key),
  // Only what is already loaded is updated; anything else is read fresh when it is opened.
  write: <T,>(key: readonly string[], update: (old: T) => T) => {
    queryClient.setQueryData<T>(key, (old) => (old === undefined ? undefined : update(old)));
  },
  refresh: (key) => void queryClient.invalidateQueries({ queryKey: key }),
};

/** Files are sent from their URI on the device. */
export type MobileChatClient = ChatClient<string>;
let current: MobileChatClient | null = null;

/** The one messaging client for the signed-in member. Switching account replaces it. */
export function getChatClient(userId: string): MobileChatClient {
  if (current?.userId !== userId) {
    current?.stop();
    current = new ChatClient<string>({
      supabase,
      userId,
      cache,
      upload: (path, file, onProgress) => uploadFile(CHAT_BUCKET, path, { uri: file.source, name: file.name, mime: file.mime }, onProgress),
      onSent: (message, conversation) => {
        if (!conversation) return;
        for (const body of messageNotifications(userId, message, conversation)) {
          void supabase.functions.invoke('send-web-push', { body }).then(({ error }) => {
            if (error) console.warn('[messaging] push notification failed:', error.message);
          });
        }
      },
    });
  }
  return current;
}
