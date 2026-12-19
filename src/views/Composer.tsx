import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../api/commands";
import { Avatar } from "../components/Avatar";
import { EmojiPicker } from "../components/Emoji";
import { Icon, type IconName } from "../components/Icon";
import { encodeMentions, mentionAt } from "../lib/compose";
import { emoji } from "../lib/emoji";
import { searchPeople } from "../lib/search";
import { useApp } from "../state/store";
import { VoiceRecorder } from "./VoiceRecorder";

/** Rascunhos por conversa (e thread), enquanto o app está aberto. */
const drafts = new Map<string, string>();

const FORMATS: { icon: IconName; label: string; mark: string }[] = [
  { icon: "bold", label: "Negrito", mark: "*" },
  { icon: "italic", label: "Itálico", mark: "_" },
  { icon: "strike", label: "Riscado", mark: "~" },
  { icon: "code", label: "Código", mark: "`" },
];

/** Um por conversa: quem usa passa `key` para o campo não misturar rascunhos. */
export function Composer({ channel, placeholder, threadTs }: { channel: string; placeholder: string; threadTs?: string }) {
  const draftKey = `${channel}:${threadTs ?? ""}`;
  const [text, setTextState] = useState(() => drafts.get(draftKey) ?? "");
  const [sending, setSending] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [caret, setCaret] = useState(0);
  const [choice, setChoice] = useState(0);
  const [dismissed, setDismissed] = useState(-1);
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const picked = useRef(new Map<string, string>());
  const claudeReady = useApp((s) => s.overview?.claude_ready ?? false);
  const users = useApp((s) => s.users);
  const recording = useApp((s) => s.recording);
  const typing = useApp((s) => s.typing[channel]);
  const typer = useApp((s) => (typing ? s.users[typing.user]?.name : undefined));

  const setText = (t: string) => {
    if (t) drafts.set(draftKey, t);
    else drafts.delete(draftKey);
    setTextState(t);
  };

  useEffect(() => box.current?.focus(), []);

  const closeVoice = () => {
    if (useApp.getState().recording === draftKey) useApp.setState({ recording: null });
  };
  // Sair da conversa encerra a gravação dela.
  useEffect(
    () => () => {
      if (useApp.getState().recording === draftKey) useApp.setState({ recording: null });
    },
    [draftKey],
  );

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const mention = mentionAt(text, caret);
  const query = mention && mention.start !== dismissed ? mention.query : null;
  const people = useMemo(() => (query === null ? [] : searchPeople(Object.values(users), query, undefined, 7)), [users, query]);
  const active = Math.min(choice, people.length - 1);

  /** Troca o trecho e deixa a seleção em [from, to]. */
  const edit = (next: string, from: number, to = from) => {
    setText(next);
    setCaret(to);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(from, to);
      // O onSelect da própria tecla chega depois, com a posição antiga: vale esta.
      setCaret(to);
    });
  };

  const insert = (s: string) => {
    const at = box.current?.selectionStart ?? text.length;
    const end = box.current?.selectionEnd ?? at;
    edit(text.slice(0, at) + s + text.slice(end), at + s.length);
  };

  const wrap = (mark: string) => {
    const a = box.current?.selectionStart ?? text.length;
    const b = box.current?.selectionEnd ?? a;
    edit(text.slice(0, a) + mark + text.slice(a, b) + mark + text.slice(b), a + mark.length, b + mark.length);
  };

  const complete = (i: number) => {
    const u = people[i];
    if (!u || !mention) return;
    picked.current.set(u.name, u.id);
    setChoice(0);
    edit(`${text.slice(0, mention.start)}@${u.name} ${text.slice(caret)}`, mention.start + u.name.length + 2);
  };

  const send = async () => {
    const t = encodeMentions(text.trim(), picked.current);
    if (!t || sending) return;
    setSending(true);
    try {
      await api.send(channel, t, threadTs);
      setText("");
      picked.current.clear();
      if (!threadTs) useApp.getState().backToPresent();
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
      setText(await api.suggest(channel, text, threadTs));
      box.current?.focus();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    } finally {
      setThinking(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (people.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setChoice((active + (e.key === "ArrowDown" ? 1 : people.length - 1)) % people.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        complete(active);
        return;
      }
      if (e.key === "Escape") {
        setDismissed(mention!.start);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "b" || e.key === "i")) {
      e.preventDefault();
      wrap(e.key === "b" ? "*" : "_");
    }
  };

  return (
    <div className="composer-wrap">
      {people.length > 0 && (
        <ul className="mention-list" role="listbox" aria-label="Mencionar">
          {people.map((u, i) => (
            <li
              key={u.id}
              role="option"
              aria-selected={i === active}
              className={i === active ? "on" : ""}
              onMouseDown={(e) => {
                e.preventDefault();
                complete(i);
              }}
            >
              <Avatar id={u.id} name={u.name} url={u.avatar} size={22} /> <b>{u.name}</b> <span>{u.title}</span>
            </li>
          ))}
        </ul>
      )}
      {recording === draftKey && (
        <div className="composer">
          <VoiceRecorder channel={channel} threadTs={threadTs} onClose={closeVoice} />
        </div>
      )}
      <div className={`composer ${thinking ? "thinking" : ""}`} hidden={recording === draftKey}>
        <div className="composer-format">
          {FORMATS.map((f) => (
            <button key={f.mark} className="icon-btn" title={f.label} aria-label={f.label} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap(f.mark)}>
              <Icon name={f.icon} size={15} />
            </button>
          ))}
        </div>
        <textarea
          ref={box}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setChoice(0);
            setDismissed(-1);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
        />
        <div className="composer-actions">
          <button className="icon-btn" title="Emoji" aria-label="Emoji" onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}>
            <Icon name="smile" size={17} />
          </button>
          <button className="icon-btn" title="Mencionar alguém" aria-label="Mencionar alguém" onClick={() => insert(caret > 0 && !/\s$/.test(text.slice(0, caret)) ? " @" : "@")}>
            <Icon name="at" size={17} />
          </button>
          <button
            className="icon-btn"
            title={recording ? "Já há uma gravação aberta" : "Gravar mensagem de voz"}
            aria-label="Gravar mensagem de voz"
            disabled={!!recording}
            onClick={() => useApp.setState({ recording: draftKey })}
          >
            <Icon name="mic" size={17} />
          </button>
          <span className="spacer" />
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
      {picker && (
        <EmojiPicker
          anchor={picker}
          onClose={() => setPicker(null)}
          onPick={(n) => {
            setPicker(null);
            insert(emoji(n) ?? `:${n}:`);
          }}
        />
      )}
    </div>
  );
}
