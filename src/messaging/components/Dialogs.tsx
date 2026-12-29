'use client';

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, Search, Users, X } from 'lucide-react';
import {
  CHAT_GROUP_MAX_MEMBERS, CHAT_GROUP_NAME_MAX, chatErrorText, chatKeys, conversationTitle, otherMember,
  type ChatConversation, type ChatMessage, type ChatPerson,
} from '@sinc/shared';
import Dialog from '../../components/moderation/Dialog';
import { useToast } from '../../context/ToastContext';
import { useChatContext } from '../ChatContext';
import { useDebounced } from '../hooks/useChat';
import ChatAvatar, { ConversationAvatar } from './ChatAvatar';
import VerifiedBadge from '@/components/common/VerifiedBadge';

export function ConfirmDialog({ title, body, action, onConfirm, onClose }: { title: string; body: string; action: string; onConfirm: () => Promise<unknown>; onClose: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      toast.error(chatErrorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open title={title} onClose={onClose} tone="danger" footer={
      <>
        <button type="button" className="sinc-btn sinc-btn-ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="sinc-btn sinc-btn-danger" onClick={() => void run()} disabled={busy}>{busy ? 'Working…' : action}</button>
      </>
    }>
      <p className="sinc-dialog-text">{body}</p>
    </Dialog>
  );
}

export function SearchField({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean }) {
  return (
    <div className="chat-search">
      <Search size={17} aria-hidden="true" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} data-autofocus={autoFocus || undefined} enterKeyHint="search" autoComplete="off" />
      {value && <button type="button" onClick={() => onChange('')} aria-label="Clear search"><X size={16} /></button>}
    </div>
  );
}

/** People you already chat with first, then anyone on SINC once you type. */
function PeoplePicker({ conversations, exclude = [], selected, onPick }: { conversations: ChatConversation[]; exclude?: string[]; selected: ChatPerson[]; onPick: (p: ChatPerson) => void }) {
  const { me, client } = useChatContext();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim());
  const search = useQuery({ queryKey: chatKeys.people(me, query), queryFn: () => client.searchPeople(query), enabled: query.length > 0 });
  const recent = useMemo(() => conversations.map((c) => otherMember(c, me)).filter((p) => !!p), [conversations, me]);
  const people: ChatPerson[] = (query ? search.data ?? [] : recent).filter((p) => !exclude.includes(p.id));
  return (
    <div className="chat-picker">
      <SearchField value={text} onChange={setText} label="Search by name or username" autoFocus />
      <div className="chat-picker-list" role="group" aria-label="People">
        {people.map((p) => {
          const on = selected.some((s) => s.id === p.id);
          return (
            <button key={p.id} type="button" className="chat-picker-row" onClick={() => onPick(p)} aria-pressed={on}>
              <ChatAvatar name={p.name || p.username || 'Member'} url={p.avatar_url} size={40} />
              <span className="chat-picker-text">
                <strong>{p.name || p.username} <VerifiedBadge userId={p.id} size={14} /></strong>
                {p.username && <span>@{p.username}</span>}
              </span>
              {on && <Check size={18} className="chat-picker-check" aria-hidden="true" />}
            </button>
          );
        })}
        {!people.length && (
          <p className="chat-hint" role="status">
            {search.isFetching || text.trim() !== query ? 'Searching…' : search.isError ? chatErrorText(search.error) : query ? `No one found for “${query}”.` : 'Search for someone by name or username.'}
          </p>
        )}
      </div>
    </div>
  );
}

function Chosen({ people, onRemove }: { people: ChatPerson[]; onRemove: (p: ChatPerson) => void }) {
  if (!people.length) return null;
  return (
    <div className="chat-chosen">
      {people.map((p) => (
        <button key={p.id} type="button" onClick={() => onRemove(p)} aria-label={`Remove ${p.name}`}>{p.name}<X size={14} aria-hidden="true" /></button>
      ))}
    </div>
  );
}

const toggle = (list: ChatPerson[], p: ChatPerson) => (list.some((x) => x.id === p.id) ? list.filter((x) => x.id !== p.id) : [...list, p]);

export function NewChatDialog({ conversations, onClose }: { conversations: ChatConversation[]; onClose: () => void }) {
  const { client, openConversation } = useChatContext();
  const toast = useToast();
  const [group, setGroup] = useState(false);
  const [name, setName] = useState('');
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const open = async (start: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    try {
      openConversation(await start());
      onClose();
    } catch (e) {
      toast.error(chatErrorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open title={group ? 'New group' : 'New message'} onClose={onClose} footer={group ? (
      <>
        <button type="button" className="sinc-btn sinc-btn-ghost" onClick={() => setGroup(false)}>Back</button>
        <button type="button" className="sinc-btn sinc-btn-primary" disabled={busy || !name.trim() || !people.length} onClick={() => void open(() => client.createGroup(name, people.map((p) => p.id)))}>
          {busy ? 'Creating…' : 'Create group'}
        </button>
      </>
    ) : undefined}>
      {group ? (
        <>
          <label className="sinc-field chat-group-name">
            <span className="sinc-field-label">Group name</span>
            <input className="chat-input" value={name} maxLength={CHAT_GROUP_NAME_MAX} onChange={(e) => setName(e.target.value)} />
          </label>
          <Chosen people={people} onRemove={(p) => setPeople(toggle(people, p))} />
        </>
      ) : (
        <button type="button" className="chat-picker-row" onClick={() => setGroup(true)}>
          <ChatAvatar name="New group" group size={40} />
          <span className="chat-picker-text"><strong>New group</strong><span>Up to {CHAT_GROUP_MAX_MEMBERS} people</span></span>
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      )}
      <PeoplePicker conversations={conversations} selected={people} onPick={(p) => (group ? setPeople(toggle(people, p)) : void open(() => client.openDirect(p.id)))} />
    </Dialog>
  );
}

export function AddPeopleDialog({ conversation, conversations, onClose }: { conversation: ChatConversation; conversations: ChatConversation[]; onClose: () => void }) {
  const { client } = useChatContext();
  const toast = useToast();
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const added = await client.addMembers(conversation.id, people.map((p) => p.id));
      if (added < people.length) toast.info('Some people could not be added.');
      onClose();
    } catch (e) {
      toast.error(chatErrorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open title="Add people" description="New members can see earlier messages in this group." onClose={onClose} footer={
      <>
        <button type="button" className="sinc-btn sinc-btn-ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="sinc-btn sinc-btn-primary" disabled={busy || !people.length} onClick={() => void add()}>{busy ? 'Adding…' : 'Add'}</button>
      </>
    }>
      <Chosen people={people} onRemove={(p) => setPeople(toggle(people, p))} />
      <PeoplePicker conversations={conversations} exclude={conversation.members.map((m) => m.id)} selected={people} onPick={(p) => setPeople(toggle(people, p))} />
    </Dialog>
  );
}

export function ForwardDialog({ message, conversations, onClose }: { message: ChatMessage; conversations: ChatConversation[]; onClose: () => void }) {
  const { me, client } = useChatContext();
  const toast = useToast();
  const [text, setText] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const list = conversations.filter((c) => !c.is_blocked && conversationTitle(c, me).toLowerCase().includes(text.trim().toLowerCase()));
  const send = async () => {
    setBusy(true);
    try {
      await client.forward(message, ids);
      toast.success(ids.length === 1 ? 'Message forwarded' : `Forwarded to ${ids.length} chats`);
      onClose();
    } catch (e) {
      toast.error(chatErrorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open title="Forward to" onClose={onClose} footer={
      <>
        <button type="button" className="sinc-btn sinc-btn-ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="sinc-btn sinc-btn-primary" disabled={busy || !ids.length} onClick={() => void send()}>{busy ? 'Forwarding…' : 'Forward'}</button>
      </>
    }>
      <div className="chat-picker">
        <SearchField value={text} onChange={setText} label="Search chats" autoFocus />
        <div className="chat-picker-list" role="group" aria-label="Chats">
          {list.map((c) => {
            const on = ids.includes(c.id);
            return (
              <button key={c.id} type="button" className="chat-picker-row" aria-pressed={on} onClick={() => setIds(on ? ids.filter((x) => x !== c.id) : [...ids, c.id])}>
                <ConversationAvatar conversation={c} me={me} size={40} />
                <span className="chat-picker-text">
                  <strong>{conversationTitle(c, me)} <VerifiedBadge userId={otherMember(c, me)?.id} size={14} /></strong>
                  {c.type === 'group' && <span><Users size={12} aria-hidden="true" /> {c.members.length} people</span>}
                </span>
                {on && <Check size={18} className="chat-picker-check" aria-hidden="true" />}
              </button>
            );
          })}
          {!list.length && <p className="chat-hint">No chats match.</p>}
        </div>
      </div>
    </Dialog>
  );
}
