import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { emoji, emojiImage, searchEmoji } from "../lib/emoji";

export function Emoji({ name }: { name: string }) {
  const native = emoji(name);
  if (native) return <span className="emoji" title={`:${name}:`}>{native}</span>;
  const url = emojiImage(name);
  return url ? <img className="emoji-img" src={url} alt={`:${name}:`} title={`:${name}:`} /> : <>{`:${name}:`}</>;
}

const W = 316;
const H = 300;

/** Seletor flutuante, preso ao botão que o abriu (`anchor`). */
export function EmojiPicker({ anchor, onPick, onClose }: { anchor: DOMRect; onPick: (name: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [onClose]);

  const left = Math.max(8, Math.min(anchor.right - W, innerWidth - W - 8));
  const top = anchor.top - H - 6 > 8 ? anchor.top - H - 6 : Math.min(anchor.bottom + 6, innerHeight - H - 8);
  const names = searchEmoji(query);
  return createPortal(
    <div className="emoji-picker" ref={box} style={{ left, top, width: W, height: H }} role="dialog" aria-label="Escolher emoji">
      <input
        autoFocus
        placeholder="Buscar emoji"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && names[0]) onPick(names[0]);
        }}
      />
      <div className="emoji-grid">
        {names.map((n) => (
          <button key={n} title={`:${n}:`} aria-label={n} onClick={() => onPick(n)}>
            <Emoji name={n} />
          </button>
        ))}
        {!names.length && <p className="side-empty">Nenhum emoji encontrado.</p>}
      </div>
    </div>,
    document.body,
  );
}
