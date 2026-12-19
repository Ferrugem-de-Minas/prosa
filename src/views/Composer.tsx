import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../api/commands";
import { Icon } from "../components/Icon";
import { useApp } from "../state/store";

export function Composer({ channel, placeholder, threadTs }: { channel: string; placeholder: string; threadTs?: string }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [thinking, setThinking] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const claudeReady = useApp((s) => s.overview?.claude_ready ?? false);
  const typing = useApp((s) => s.typing[channel]);
  const typer = useApp((s) => (typing ? s.users[typing.user]?.name : undefined));

  useEffect(() => {
    setText("");
    box.current?.focus();
  }, [channel, threadTs]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    try {
      await api.send(channel, t, threadTs);
      setText("");
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    } finally {
      setSending(false);
      box.current?.focus();
    }
  };

  const suggest = async () => {
    setThinking(true);
    try {
      // O que já está escrito vira a orientação do rascunho.
      const draft = await api.suggest(channel, text, threadTs);
      setText(draft);
      box.current?.focus();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    } finally {
      setThinking(false);
    }
  };

  return (
    <div className="composer-wrap">
      <div className={`composer ${thinking ? "thinking" : ""}`}>
        <textarea
          ref={box}
          rows={1}
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="composer-actions">
          <button
            className="suggest"
            onClick={suggest}
            disabled={thinking || !claudeReady}
            title={claudeReady ? "O Claude escreve um rascunho. Se você já escreveu algo, ele usa como orientação." : "Configure o Claude nas Preferências"}
          >
            <Icon name="sparkle" size={14} /> {thinking ? "Escrevendo…" : "Sugerir"}
          </button>
          <button className="send" onClick={send} disabled={!text.trim() || sending} aria-label="Enviar">
            <Icon name="send" size={16} />
          </button>
        </div>
      </div>
      <div className="composer-hint">
        {typer ? (
          <span className="typing">{typer} está digitando…</span>
        ) : (
          <span>
            <b>Enter</b> envia · <b>Shift+Enter</b> quebra a linha
          </span>
        )}
      </div>
    </div>
  );
}
