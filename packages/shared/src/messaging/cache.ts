/** Pure updates applied to cached conversations and history when something is sent or arrives live. */
import type { ChatConversation, ChatMessage, ChatReaction } from './model';

/** React Query's infinite shape. Pages run newest first, as get_messages() returns them. */
export interface ChatHistory {
  pages: ChatMessage[][];
  pageParams: (string | null)[];
}

const isSame = (a: ChatMessage, b: ChatMessage) => a.id === b.id || (!!a.client_id && a.client_id === b.client_id && a.sender_id === b.sender_id);

const mapHistory = (h: ChatHistory, fn: (m: ChatMessage) => ChatMessage): ChatHistory => ({ ...h, pages: h.pages.map((p) => p.map(fn)) });

/** Adds a message, or replaces the copy already there, so the same event twice changes nothing. */
export function upsertMessage(h: ChatHistory, m: ChatMessage): ChatHistory {
  if (h.pages.some((p) => p.some((x) => isSame(x, m)))) return patchMessage(h, m);
  const [first = [], ...rest] = h.pages;
  const at = first.findIndex((x) => x.created_at <= m.created_at);
  // Older than everything on the first page: it belongs to a page that is loaded on its own.
  if (at === -1 && first.length > 0) return rest.length > 0 ? h : { ...h, pages: [[...first, m]] };
  const page = at === -1 ? [m] : [...first.slice(0, at), m, ...first.slice(at)];
  return { ...h, pages: [page, ...rest] };
}

/** Replaces a message where it is, and refreshes the quotes of it in replies. */
export function patchMessage(h: ChatHistory, m: ChatMessage): ChatHistory {
  return mapHistory(h, (x) => {
    if (isSame(x, m)) return m;
    if (x.reply_to?.id === m.id) return { ...x, reply_to: { ...x.reply_to, content: m.content, attachments: m.attachments, deleted_at: m.deleted_at } };
    return x;
  });
}

const withReaction = (list: ChatReaction[], userId: string, emoji: string | null): ChatReaction[] => {
  const at = list.findIndex((r) => r.user_id === userId);
  if (!emoji) return list.filter((r) => r.user_id !== userId);
  return at === -1 ? [...list, { user_id: userId, emoji }] : list.map((r, i) => (i === at ? { user_id: userId, emoji } : r));
};

export function setReaction(h: ChatHistory, messageId: string, userId: string, emoji: string | null): ChatHistory {
  return mapHistory(h, (m) => (m.id === messageId ? { ...m, reactions: withReaction(m.reactions, userId, emoji) } : m));
}

/** Oldest first, for display. */
export const flattenHistory = (h: Pick<ChatHistory, 'pages'> | undefined): ChatMessage[] => (h ? h.pages.flat().reverse() : []);

export function sortConversations(list: ChatConversation[]): ChatConversation[] {
  return [...list].sort((a, b) => Number(!!b.pinned_at) - Number(!!a.pinned_at) || Date.parse(b.updated_at) - Date.parse(a.updated_at));
}

export const patchConversation = (list: ChatConversation[], id: string, patch: Partial<ChatConversation>) =>
  sortConversations(list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

/** Returns null when the conversation is not in the list, so the caller knows to fetch it. */
export function applyIncoming(list: ChatConversation[], m: ChatMessage, me: string, isOpen: boolean, now = Date.now()): ChatConversation[] | null {
  const c = list.find((x) => x.id === m.conversation_id);
  if (!c) return null;
  if (c.last_message?.id === m.id) return patchConversation(list, c.id, { last_message: m });
  if (c.last_message && c.last_message.created_at > m.created_at) return list;
  const mine = m.sender_id === me;
  // Same rule as the database: a muted chat stays archived until its owner writes in it.
  const muted = c.muted_until === 'infinity' || (!!c.muted_until && Date.parse(c.muted_until) > now);
  const counts = !mine && !isOpen && m.kind === 'text';
  return patchConversation(list, c.id, {
    last_message: m,
    updated_at: m.created_at,
    unread_count: mine ? 0 : counts ? Math.min(c.unread_count + 1, 100) : c.unread_count,
    marked_unread: mine ? false : c.marked_unread,
    archived_at: muted && !mine ? c.archived_at : null,
  });
}

export function patchMember(list: ChatConversation[], conversationId: string | null, userId: string, patch: Partial<ChatConversation['members'][number]>): ChatConversation[] {
  return list.map((c) =>
    (conversationId && c.id !== conversationId) || !c.members.some((m) => m.id === userId)
      ? c
      : { ...c, members: c.members.map((m) => (m.id === userId ? { ...m, ...patch } : m)) },
  );
}
