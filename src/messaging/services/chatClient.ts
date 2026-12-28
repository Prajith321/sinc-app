import { ChatClient, pushMessage, CHAT_BUCKET, type ChatCache, type ChatConversation, type ChatMessage, type OutgoingFile } from '@sinc/shared';
import { supabase, supabaseProjectUrl, supabasePublishableKey } from '../../lib/supabase';
import { queryClient } from '../../lib/queryClient';
import { dispatchGroupPushNotification, dispatchServerPushNotification } from '../../lib/pushNotificationService';

const cache: ChatCache = {
  read: (key) => queryClient.getQueryData(key),
  // Only what is already loaded is updated; anything else is read fresh when it is opened.
  write: <T,>(key: readonly string[], update: (old: T) => T) => {
    queryClient.setQueryData<T>(key, (old) => (old === undefined ? undefined : update(old)));
  },
  refresh: (key) => void queryClient.invalidateQueries({ queryKey: key }),
};

/** Uploads with real progress, which the storage client does not report. */
async function upload(path: string, file: OutgoingFile<File>, onProgress: (fraction: number) => void): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Not authenticated');
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${supabaseProjectUrl}/storage/v1/object/${CHAT_BUCKET}/${path}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', supabasePublishableKey);
    xhr.setRequestHeader('Content-Type', file.mime);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(xhr.responseText || 'Upload failed')));
    xhr.onerror = () => reject(new Error('Network error while uploading'));
    xhr.send(file.source);
  });
}

function notifyRecipients(me: string, message: ChatMessage, conversation: ChatConversation | undefined) {
  if (conversation) void pushMessage(me, message, conversation, dispatchServerPushNotification, dispatchGroupPushNotification);
}

let current: ChatClient<File> | null = null;

/** The one messaging client for the signed-in member. Switching account replaces it. */
export function getChatClient(userId: string): ChatClient<File> {
  if (current?.userId !== userId) {
    current?.stop();
    current = new ChatClient<File>({ supabase, userId, cache, upload, onSent: (m, c) => notifyRecipients(userId, m, c) });
  }
  return current;
}
