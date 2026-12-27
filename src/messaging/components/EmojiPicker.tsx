'use client';

import React from 'react';
import ActionMenu, { type MenuAnchor } from './ActionMenu';

const EMOJI =
  '😀 😄 😁 😂 🤣 😊 😍 🥰 😘 😎 🤓 🤔 🙂 😉 😅 😌 😴 😮 😢 😭 😤 😡 🥳 🤯 😬 🙄 🤗 🤝 👍 👎 👏 🙌 🙏 💪 👋 👌 ✌️ 🤞 🫶 👀 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 🔥 ✨ ⭐ 🎉 🎂 🎁 🏆 🚀 💡 ✅ ❌ ⚠️ 💯 ☕ 🍕 🎵'.split(' ');

/** A small set of common emoji. Any other one can be typed from the keyboard. */
export default function EmojiPicker({ anchor, label, onPick, onClose }: { anchor: MenuAnchor; label: string; onPick: (emoji: string) => void; onClose: () => void }) {
  return (
    <ActionMenu
      anchor={anchor}
      label={label}
      actions={[]}
      onClose={onClose}
      header={
        <div className="chat-emoji-grid">
          {EMOJI.map((e) => (
            <button key={e} type="button" role="menuitem" onClick={() => { onClose(); onPick(e); }}>{e}</button>
          ))}
        </div>
      }
    />
  );
}
