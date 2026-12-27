'use client';

import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { FileText, Paperclip, Play, SendHorizontal, Smile, X, Check, Pencil, Reply } from 'lucide-react';
import {
  attachmentKind, CHAT_MAX_ATTACHMENTS, CHAT_MIME_TYPES, chatErrorText, checkAttachment, MESSAGE_MAX_LENGTH, messageText,
  type ChatMessage, type OutgoingFile,
} from '@sinc/shared';
import { useToast } from '../../context/ToastContext';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useChatContext } from '../ChatContext';
import { anchorBelow, type MenuAnchor } from './ActionMenu';
import EmojiPicker from './EmojiPicker';

export type ComposerMode = { type: 'reply' | 'edit'; message: ChatMessage } | null;
export interface ComposerHandle {
  addFiles: (files: File[]) => void;
}

/** Unsent text, kept while moving between chats. */
const drafts = new Map<string, string>();
const ACCEPT = [...new Set(Object.values(CHAT_MIME_TYPES)), ...Object.keys(CHAT_MIME_TYPES).map((e) => `.${e}`)].join(',');

/** Pixel size of an image or video, so its bubble has the right shape before it loads. */
function measure(url: string, mime: string): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    if (attachmentKind(mime) === 'image') {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve({});
      img.src = url;
    } else {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => resolve({ width: video.videoWidth, height: video.videoHeight });
      video.onerror = () => resolve({});
      video.src = url;
    }
  });
}

interface Props {
  conversationId: string;
  recipient: string;
  mode: ComposerMode;
  onModeChange: (mode: ComposerMode) => void;
  onTyping: () => void;
  onStopped: () => void;
  authorName: (id: string) => string;
  handle: React.Ref<ComposerHandle>;
}

export default function Composer({ conversationId, recipient, mode, onModeChange, onTyping, onStopped, authorName, handle }: Props) {
  const { client } = useChatContext();
  const toast = useToast();
  const [text, setText] = useState(() => drafts.get(conversationId) ?? '');
  const [files, setFiles] = useState<OutgoingFile<File>[]>([]);
  const [emojiAt, setEmojiAt] = useState<MenuAnchor | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const count = useRef(0);
  // Phones: Return adds a line, as in any messaging app, and the button sends.
  const touch = useMediaQuery('(hover: none) and (pointer: coarse)');
  const editing = mode?.type === 'edit' ? mode.message : null;

  // Editing borrows the box; the draft comes back afterwards.
  const [editFor, setEditFor] = useState<string | null>(null);
  if ((editing?.id ?? null) !== editFor) {
    setEditFor(editing?.id ?? null);
    setText(editing ? editing.content : drafts.get(conversationId) ?? '');
  }

  useEffect(() => {
    if (mode) input.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (!window.matchMedia('(hover: none)').matches) input.current?.focus({ preventScroll: true });
    return onStopped;
  }, [conversationId, onStopped]);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const change = (value: string) => {
    setText(value);
    if (editing) return;
    if (value) drafts.set(conversationId, value);
    else drafts.delete(conversationId);
    if (value.trim()) onTyping();
    else onStopped();
  };

  const addFiles = useCallback(async (list: File[]) => {
    const accepted: OutgoingFile<File>[] = [];
    for (const f of list) {
      const result = checkAttachment(f);
      if ('error' in result) {
        toast.error(result.error);
        continue;
      }
      if (count.current >= CHAT_MAX_ATTACHMENTS) {
        toast.error(`You can send up to ${CHAT_MAX_ATTACHMENTS} files at once.`);
        break;
      }
      count.current++;
      const previewUrl = attachmentKind(result.mime) === 'file' ? undefined : URL.createObjectURL(f);
      accepted.push({ source: f, name: f.name, mime: result.mime, size: f.size, previewUrl, ...(previewUrl ? await measure(previewUrl, result.mime) : {}) });
    }
    setFiles((old) => [...old, ...accepted]);
    input.current?.focus();
  }, [toast]);
  useImperativeHandle(handle, () => ({ addFiles: (list) => void addFiles(list) }), [addFiles]);

  const removeFile = (f: OutgoingFile<File>) => {
    if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    count.current--;
    setFiles((old) => old.filter((x) => x !== f));
  };

  const trimmed = text.trim();
  const canSend = editing ? !!trimmed && trimmed !== editing.content && !saving : !!trimmed || files.length > 0;

  const submit = async () => {
    if (!canSend) return;
    onStopped();
    if (editing) {
      setSaving(true);
      try {
        await client.edit(editing, trimmed);
        onModeChange(null);
      } catch (e) {
        toast.error(chatErrorText(e));
      } finally {
        setSaving(false);
      }
      return;
    }
    client.send({ conversationId, text: trimmed, files, replyTo: mode?.message });
    drafts.delete(conversationId);
    count.current = 0;
    setText('');
    setFiles([]);
    onModeChange(null);
    input.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // While composing Japanese, Chinese or Korean text, Enter picks the word.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !touch) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape' && mode) {
      e.preventDefault();
      onModeChange(null);
    }
  };

  const insert = (emoji: string) => {
    const el = input.current;
    const at = el?.selectionStart ?? text.length;
    const next = text.slice(0, at) + emoji + text.slice(el?.selectionEnd ?? at);
    if (next.length > MESSAGE_MAX_LENGTH) return;
    change(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + emoji.length, at + emoji.length);
    });
  };

  const left = MESSAGE_MAX_LENGTH - text.length;
  return (
    <form className="chat-composer" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {mode && (
        <div className="chat-composer-context">
          {mode.type === 'edit' ? <Pencil size={16} aria-hidden="true" /> : <Reply size={16} aria-hidden="true" />}
          <span><strong>{mode.type === 'edit' ? 'Edit message' : `Reply to ${authorName(mode.message.sender_id)}`}</strong><span>{messageText(mode.message)}</span></span>
          <button type="button" className="chat-icon-btn" onClick={() => onModeChange(null)} aria-label={mode.type === 'edit' ? 'Cancel editing' : 'Cancel reply'}><X size={18} /></button>
        </div>
      )}
      {files.length > 0 && !editing && (
        <ul className="chat-tray" aria-label="Files to send">
          {files.map((f) => {
            const kind = attachmentKind(f.mime);
            return (
              <li key={f.previewUrl ?? `${f.name}-${f.size}`} title={f.name}>
                {kind === 'image' ? <img src={f.previewUrl} alt={f.name} /> : kind === 'video' ? <><video src={`${f.previewUrl}#t=0.1`} preload="metadata" muted playsInline /><Play size={18} fill="currentColor" aria-hidden="true" /></> : <span className="chat-tray-file"><FileText size={20} aria-hidden="true" /><span>{f.name}</span></span>}
                <button type="button" onClick={() => removeFile(f)} aria-label={`Remove ${f.name}`}><X size={14} /></button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="chat-composer-row">
        {!editing && <button type="button" className="chat-icon-btn" onClick={() => picker.current?.click()} aria-label="Attach files" title="Attach files"><Paperclip size={20} /></button>}
        <input ref={picker} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <div className="chat-composer-box">
          <textarea
            ref={input}
            rows={1}
            value={text}
            maxLength={MESSAGE_MAX_LENGTH}
            placeholder={`Message ${recipient}`}
            aria-label={`Message ${recipient}`}
            enterKeyHint={touch ? 'enter' : 'send'}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              const pasted = Array.from(e.clipboardData.files);
              if (!pasted.length || editing) return;
              e.preventDefault();
              void addFiles(pasted);
            }}
          />
          {!touch && <button type="button" className="chat-icon-btn" aria-label="Insert emoji" title="Insert emoji" aria-haspopup="menu" onClick={(e) => setEmojiAt(anchorBelow(e.currentTarget))}><Smile size={20} /></button>}
        </div>
        <button type="submit" className="chat-send" disabled={!canSend} aria-label={editing ? 'Save changes' : 'Send'} title={editing ? 'Save changes' : 'Send'}>{editing ? <Check size={20} /> : <SendHorizontal size={20} />}</button>
      </div>
      {left <= 200 && <p className="chat-count" role="status">{left} characters left</p>}
      {emojiAt && <EmojiPicker anchor={emojiAt} label="Insert emoji" onPick={insert} onClose={() => setEmojiAt(null)} />}
    </form>
  );
}
