'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, FileText, ImageOff, Play, X } from 'lucide-react';
import { attachmentKind, chatErrorText, formatBytes, type ChatAttachment } from '@sinc/shared';
import { useChatContext } from '../ChatContext';
import { useAttachmentUrl } from '../hooks/useChat';
import { useToast } from '../../context/ToastContext';

export function useDownload() {
  const { client } = useChatContext();
  const toast = useToast();
  return async (a: ChatAttachment) => {
    try {
      const link = document.createElement('a');
      link.href = await client.downloadUrl(a);
      link.download = a.name;
      link.click();
    } catch (e) {
      toast.error(chatErrorText(e));
    }
  };
}

/** Image or video thumbnail. Its box has the final size before the file loads, so nothing jumps. */
export function MediaThumb({ attachment: a, localUrl, single, onOpen }: { attachment: ChatAttachment; localUrl?: string; single?: boolean; onOpen?: () => void }) {
  const { me } = useChatContext();
  const signed = useAttachmentUrl(me, localUrl ? undefined : a.path);
  const [broken, setBroken] = useState(false);
  const url = localUrl ?? signed.data;
  const video = attachmentKind(a.mime) === 'video';
  const ratio = single && a.width && a.height ? Math.min(Math.max(a.width / a.height, 0.6), 1.9) : 1;
  return (
    <button type="button" className="chat-media" style={{ aspectRatio: single && !a.width ? 4 / 3 : ratio }} onClick={onOpen} disabled={!onOpen} aria-label={`Open ${video ? 'video' : 'photo'} ${a.name}`}>
      {broken || signed.isError ? (
        <span className="chat-media-missing"><ImageOff size={20} aria-hidden="true" />Not available</span>
      ) : url && video ? (
        // The fragment makes Safari paint the first frame.
        <video src={`${url}#t=0.1`} preload="metadata" muted playsInline onError={() => setBroken(true)} />
      ) : url ? (
        <img src={url} alt={a.name} loading="lazy" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <span className="chat-skeleton" />
      )}
      {video && !broken && <span className="chat-media-play"><Play size={20} fill="currentColor" aria-hidden="true" /></span>}
    </button>
  );
}

export function FileCard({ attachment: a, pending }: { attachment: ChatAttachment; pending?: boolean }) {
  const download = useDownload();
  return (
    <button type="button" className="chat-file" onClick={() => void download(a)} disabled={pending} aria-label={`Download ${a.name}, ${formatBytes(a.size)}`}>
      <span className="chat-file-icon"><FileText size={20} aria-hidden="true" /></span>
      <span className="chat-file-text">
        <span className="chat-file-name">{a.name}</span>
        <span className="chat-file-size">{formatBytes(a.size)}</span>
      </span>
      {!pending && <Download size={18} aria-hidden="true" />}
    </button>
  );
}

interface LightboxProps {
  items: ChatAttachment[];
  index: number;
  onClose: () => void;
}

export function Lightbox({ items, index, onClose }: LightboxProps) {
  const { me } = useChatContext();
  const [at, setAt] = useState(index);
  const download = useDownload();
  const ref = useRef<HTMLDivElement>(null);
  const item = items[at];
  const { data: url, isError } = useAttachmentUrl(me, item.path);
  const many = items.length > 1;
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const el = ref.current;
    el?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      else if (e.key === 'ArrowRight') setAt((i) => (i + 1) % items.length);
      else if (e.key === 'ArrowLeft') setAt((i) => (i - 1 + items.length) % items.length);
      else if (e.key === 'Tab') {
        const list = Array.from(el?.querySelectorAll<HTMLElement>('button, video') ?? []);
        const edge = e.shiftKey ? list[0] : list[list.length - 1];
        if (document.activeElement !== edge) return;
        (e.shiftKey ? list[list.length - 1] : list[0]).focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      trigger?.focus?.({ preventScroll: true });
    };
  }, [items.length]);

  return createPortal(
    <div ref={ref} className="chat-lightbox" role="dialog" aria-modal="true" aria-label={item.name} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="chat-lightbox-bar">
        <span className="chat-lightbox-name">{item.name}{many && ` · ${at + 1} of ${items.length}`}</span>
        <button type="button" onClick={() => void download(item)} aria-label="Download"><Download size={20} /></button>
        <button type="button" onClick={onClose} aria-label="Close"><X size={22} /></button>
      </div>
      {isError ? <p>This file is no longer available.</p> : !url ? <span className="chat-spinner" role="status" aria-label="Loading" /> : attachmentKind(item.mime) === 'video' ? (
        <video key={url} src={url} controls autoPlay playsInline />
      ) : (
        <img key={url} src={url} alt={item.name} />
      )}
      {many && (
        <>
          <button type="button" className="chat-lightbox-prev" onClick={() => setAt((at - 1 + items.length) % items.length)} aria-label="Previous"><ChevronLeft size={26} /></button>
          <button type="button" className="chat-lightbox-next" onClick={() => setAt((at + 1) % items.length)} aria-label="Next"><ChevronRight size={26} /></button>
        </>
      )}
    </div>,
    document.body,
  );
}
