'use client';

import React, { memo, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Archive, ArchiveRestore, BellOff, Bell, ChevronDown, MailOpen, Mail, MessageSquarePlus, Pin, PinOff, Trash2, WifiOff } from 'lucide-react';
import {
  chatErrorText, chatKeys, conversationPreview, conversationTitle, deliveryStatus, isMuted, isUnread, listTime, messageText, otherMember,
  searchSnippet, splitMatches, type ChatConversation, type ChatMessage,
} from '@sinc/shared';
import { useToast } from '../../context/ToastContext';
import { useChatContext } from '../ChatContext';
import { useConnection, useDebounced } from '../hooks/useChat';
import ActionMenu, { anchorBelow, type MenuAnchor } from './ActionMenu';
import ChatAvatar, { ConversationAvatar } from './ChatAvatar';
import { ConfirmDialog, SearchField } from './Dialogs';
import { Ticks } from './MessageRow';
import VerifiedBadge from '@/components/common/VerifiedBadge';

type Filter = 'all' | 'unread' | 'groups' | 'archived';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'groups', label: 'Groups' },
  { id: 'archived', label: 'Archived' },
];

const EMPTY: Record<Filter, string> = {
  all: 'No conversations yet.',
  unread: 'You are all caught up.',
  groups: 'You are not in any groups yet.',
  archived: 'Nothing archived.',
};

export function Highlight({ text, query }: { text: string; query: string }) {
  return <>{splitMatches(text, query).map((p, i) => (p.type === 'match' ? <mark key={i}>{p.value}</mark> : p.value))}</>;
}

/** What can be done with a conversation, shared by the list menu. */
export function useConversationActions() {
  const { client } = useChatContext();
  const toast = useToast();
  return (c: ChatConversation, patch: Parameters<typeof client.updateSettings>[1], done?: string) =>
    client.updateSettings(c.id, patch).then(() => done && toast.success(done), (e) => toast.error(chatErrorText(e)));
}

const Row = memo(function Row({ conversation: c, me, active, query, onOpen, onMenu }: {
  conversation: ChatConversation;
  me: string;
  active: boolean;
  query: string;
  onOpen: (id: string) => void;
  onMenu: (c: ChatConversation, at: MenuAnchor) => void;
}) {
  const unread = isUnread(c) && !active;
  const title = conversationTitle(c, me);
  const muted = isMuted(c);
  const status = c.last_message && !c.last_message.deleted_at ? deliveryStatus(c.last_message, c.members, me) : undefined;
  return (
    <li className={`chat-row${active ? ' is-active' : ''}${unread ? ' is-unread' : ''}`} onContextMenu={(e) => { e.preventDefault(); onMenu(c, { x: e.clientX, y: e.clientY }); }}>
      <button type="button" className="chat-row-main" onClick={() => onOpen(c.id)} aria-current={active || undefined}>
        <ConversationAvatar conversation={c} me={me} />
        <span className="chat-row-text">
          <span className="chat-row-line">
            <span className="chat-row-name"><Highlight text={title} query={query} /> <VerifiedBadge userId={otherMember(c, me)?.id} size={14} /></span>
            {c.last_message && <time dateTime={c.updated_at}>{listTime(c.updated_at)}</time>}
          </span>
          <span className="chat-row-line">
            <span className="chat-row-preview">{status && <Ticks status={status} />}{conversationPreview(c, me)}</span>
            {muted && <BellOff size={14} aria-label="Muted" />}
            {c.pinned_at && <Pin size={14} aria-label="Pinned" />}
            {unread && <span className={`chat-badge${muted ? ' is-muted' : ''}`} aria-label={c.unread_count ? `${c.unread_count} unread` : 'Marked unread'}>{c.unread_count > 99 ? '99+' : c.unread_count || ''}</span>}
          </span>
        </span>
      </button>
      <button type="button" className="chat-row-more" aria-label={`Options for ${title}`} aria-haspopup="menu" onClick={(e) => onMenu(c, anchorBelow(e.currentTarget))}>
        <ChevronDown size={18} />
      </button>
    </li>
  );
});

export function ListSkeleton() {
  return (
    <div className="chat-list-skeleton" role="status" aria-label="Loading conversations">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i}><span className="chat-skeleton is-circle" /><span><span className="chat-skeleton" /><span className="chat-skeleton" /></span></div>
      ))}
    </div>
  );
}

interface Props {
  conversations: ChatConversation[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  activeId: string | null;
  onOpen: (id: string) => void;
  onOpenMessage: (m: ChatMessage) => void;
  onNewChat: () => void;
  user: { id: string; name: string; avatarUrl?: string | null };
}

export default function ConversationList({ conversations, loading, error, onRetry, activeId, onOpen, onOpenMessage, onNewChat, user }: Props) {
  const { me, client, openConversation, openProfile } = useChatContext();
  const toast = useToast();
  const update = useConversationActions();
  const connection = useConnection(me);
  const [filter, setFilter] = useState<Filter>('all');
  const [text, setText] = useState('');
  const [menu, setMenu] = useState<{ c: ChatConversation; at: MenuAnchor } | null>(null);
  const [deleting, setDeleting] = useState<ChatConversation | null>(null);
  const query = useDebounced(text.trim());
  const searching = text.trim().length > 0;

  const hits = useQuery({ queryKey: chatKeys.search(me, 'all', query), queryFn: () => client.search(query), enabled: query.length >= 2, staleTime: 30_000 });
  const people = useQuery({ queryKey: chatKeys.people(me, query), queryFn: () => client.searchPeople(query), enabled: query.length >= 2, staleTime: 30_000 });

  const visible = useMemo(() => {
    if (searching) {
      const q = text.trim().toLowerCase();
      return conversations.filter((c) => conversationTitle(c, me).toLowerCase().includes(q) || c.members.some((m) => m.id !== me && m.username?.toLowerCase().includes(q)));
    }
    return conversations.filter((c) =>
      filter === 'archived' ? !!c.archived_at : !c.archived_at && (filter === 'all' || (filter === 'unread' ? isUnread(c) || c.id === activeId : c.type === 'group')));
  }, [conversations, filter, searching, text, me, activeId]);

  const known = useMemo(() => new Set(conversations.map((c) => otherMember(c, me)?.id)), [conversations, me]);
  const newPeople = (people.data ?? []).filter((p) => !known.has(p.id));
  const waiting = searching && (query !== text.trim() || hits.isFetching || people.isFetching);
  const archivedCount = conversations.filter((c) => c.archived_at).length;
  const nothing = searching && !waiting && !visible.length && !hits.data?.length && !newPeople.length;

  const startDirect = async (id: string) => {
    try {
      openConversation(await client.openDirect(id));
      setText('');
    } catch (e) {
      toast.error(chatErrorText(e));
    }
  };

  const m = menu?.c;
  return (
    <section className="chat-list" aria-label="Conversations">
      <header className="chat-list-head">
        <button type="button" className="chat-self" onClick={() => openProfile({ id: user.id })} aria-label="Your profile"><ChatAvatar name={user.name} url={user.avatarUrl} size={36} /></button>
        <h1>Messages</h1>
        <button type="button" className="chat-icon-btn" onClick={onNewChat} aria-label="New message" title="New message"><MessageSquarePlus size={21} /></button>
      </header>
      <SearchField value={text} onChange={setText} label="Search people and messages" />
      {!searching && (
        <div className="chat-filters" role="group" aria-label="Filter conversations">
          {FILTERS.filter((f) => f.id !== 'archived' || archivedCount > 0 || filter === 'archived').map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
      )}
      {connection === 'offline' && <p className="chat-offline" role="status"><WifiOff size={15} aria-hidden="true" />Reconnecting. New messages will appear when you are back online.</p>}

      <div className="chat-list-scroll">
        {loading ? <ListSkeleton /> : error && !conversations.length ? (
          <div className="chat-empty">
            <p>{chatErrorText(error)}</p>
            <button type="button" className="sinc-btn sinc-btn-secondary" onClick={onRetry}>Try again</button>
          </div>
        ) : (
          <>
            {searching && visible.length > 0 && <h2>Chats</h2>}
            <ul>
              {visible.map((c) => (
                <Row key={c.id} conversation={c} me={me} active={c.id === activeId} query={searching ? text : ''} onOpen={onOpen} onMenu={(conversation, at) => setMenu({ c: conversation, at })} />
              ))}
            </ul>
            {!searching && !visible.length && (
              <div className="chat-empty">
                <p>{EMPTY[filter]}</p>
                {filter === 'all' && <button type="button" className="sinc-btn sinc-btn-primary" onClick={onNewChat}>Start a conversation</button>}
              </div>
            )}
          </>
        )}
        {searching && !!hits.data?.length && (
          <>
            <h2>Messages</h2>
            <ul>
              {hits.data.map((h) => {
                const c = conversations.find((x) => x.id === h.conversation_id);
                return (
                  <li key={h.id} className="chat-row">
                    <button type="button" className="chat-row-main" onClick={() => onOpenMessage(h)}>
                      {c ? <ConversationAvatar conversation={c} me={me} size={40} /> : <ChatAvatar name={h.sender?.name ?? 'Member'} url={h.sender?.avatar_url} size={40} />}
                      <span className="chat-row-text">
                        <span className="chat-row-line"><span className="chat-row-name">{c ? conversationTitle(c, me) : h.sender?.name} <VerifiedBadge userId={c ? otherMember(c, me)?.id : h.sender_id} size={14} /></span><time dateTime={h.created_at}>{listTime(h.created_at)}</time></span>
                        <span className="chat-row-line"><span className="chat-row-preview">{h.sender_id === me && 'You: '}<Highlight text={searchSnippet(messageText(h), query)} query={query} /></span></span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {searching && newPeople.length > 0 && (
          <>
            <h2>People on SINC</h2>
            <ul>
              {newPeople.map((p) => (
                <li key={p.id} className="chat-row">
                  <button type="button" className="chat-row-main" onClick={() => void startDirect(p.id)}>
                    <ChatAvatar name={p.name || p.username || 'Member'} url={p.avatar_url} size={40} />
                    <span className="chat-row-text">
                      <span className="chat-row-name"><Highlight text={p.name || p.username || 'Member'} query={query} /> <VerifiedBadge userId={p.id} size={14} /></span>
                      <span className="chat-row-preview">@{p.username}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {waiting && <p className="chat-hint" role="status">Searching…</p>}
        {searching && hits.isError && <p className="chat-hint" role="alert">{chatErrorText(hits.error)}</p>}
        {nothing && !hits.isError && <p className="chat-hint" role="status">Nothing found for “{text.trim()}”.</p>}
      </div>

      {menu && m && (
        <ActionMenu
          anchor={menu.at}
          label={`Options for ${conversationTitle(m, me)}`}
          onClose={() => setMenu(null)}
          actions={[
            isUnread(m)
              ? { label: 'Mark as read', icon: MailOpen, onSelect: () => void client.markRead(m.id) }
              : { label: 'Mark as unread', icon: Mail, onSelect: () => void update(m, { marked_unread: true }) },
            m.pinned_at
              ? { label: 'Unpin', icon: PinOff, onSelect: () => void update(m, { pinned_at: null }) }
              : { label: 'Pin', icon: Pin, onSelect: () => void update(m, { pinned_at: new Date().toISOString() }) },
            isMuted(m)
              ? { label: 'Unmute', icon: Bell, onSelect: () => void update(m, { muted_until: null }) }
              : { label: 'Mute', icon: BellOff, onSelect: () => void update(m, { muted_until: 'infinity' }, 'Notifications muted') },
            m.archived_at
              ? { label: 'Unarchive', icon: ArchiveRestore, onSelect: () => void update(m, { archived_at: null }) }
              : { label: 'Archive', icon: Archive, onSelect: () => void update(m, { archived_at: new Date().toISOString() }, 'Conversation archived') },
            { label: 'Delete chat', icon: Trash2, danger: true, onSelect: () => setDeleting(m) },
          ]}
        />
      )}
      {deleting && <DeleteChatDialog conversation={deleting} onClose={() => setDeleting(null)} />}
    </section>
  );
}

export function DeleteChatDialog({ conversation: c, onClose }: { conversation: ChatConversation; onClose: () => void }) {
  const { me, client, openConversation } = useChatContext();
  return (
    <ConfirmDialog
      title="Delete chat?"
      body={`Your copy of the messages with ${conversationTitle(c, me)} will be removed and cannot be restored. Other people keep theirs.${c.type === 'group' ? ' You stay in the group and will see new messages.' : ''}`}
      action="Delete chat"
      onConfirm={async () => {
        await client.clearConversation(c.id);
        openConversation(null);
      }}
      onClose={onClose}
    />
  );
}
