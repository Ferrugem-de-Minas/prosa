import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../api/commands";
import type { Attachment, Message } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Emoji, EmojiPicker } from "../components/Emoji";
import { FileAudio, isAudio } from "../components/FileAudio";
import { FileImage, FileLink } from "../components/FileImage";
import { Icon } from "../components/Icon";
import { canDelete, canEdit } from "../lib/compose";
import { dayLabel, sameDay, time } from "../lib/format";
import { parse, render, type Names } from "../lib/mrkdwn";
import { useApp } from "../state/store";
import { HuddleCard } from "./Huddle";
import { DeleteMessage, MessageEditor } from "./MessageEdit";

const SYSTEM = new Set(["channel_join", "channel_leave", "channel_topic", "channel_purpose", "channel_name", "group_join", "group_leave"]);
const QUICK = ["+1", "white_check_mark", "eyes"];

export function useNames(): Names {
  const users = useApp((s) => s.users);
  const groups = useApp((s) => s.groups);
  const conversations = useApp((s) => s.conversations);
  return useMemo(
    () => ({
      user: (id: string) => users[id]?.name ?? id,
      group: (id: string) => groups[id],
      channel: (id: string) => conversations.find((c) => c.id === id)?.name ?? id,
    }),
    [users, groups, conversations],
  );
}

interface Props {
  messages: Message[];
  channel: string;
  inThread?: boolean;
  /** Há mensagens mais antigas para buscar ao rolar para cima. */
  hasMore?: boolean;
  loadingOlder?: boolean;
  onOlder?: () => void;
  /** Mensagem a mostrar no meio da tela e destacar. */
  focus?: string;
}

/** Mensagens agrupadas: mesmo autor em menos de 5 minutos não repete nome e foto. */
export function MessageList({ messages, channel, inThread = false, hasMore = false, loadingOlder = false, onOlder, focus }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(!focus);
  const focused = useRef(false);
  const before = useRef({ first: "", height: 0 });
  const [away, setAway] = useState(false);
  const [picker, setPicker] = useState<{ ts: string; at: DOMRect } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const names = useNames();
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.overview?.session?.user_id);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const first = messages[0]?.ts ?? "";
    const old = before.current;
    // Entraram mensagens antigas em cima: continua mostrando o que você estava lendo.
    if (old.first && first !== old.first && messages.some((m) => m.ts === old.first)) el.scrollTop += el.scrollHeight - old.height;
    else if (stick.current) el.scrollTop = el.scrollHeight;
    if (focus && !focused.current) {
      const target = el.querySelector(`[data-ts="${CSS.escape(focus)}"]`);
      if (target) {
        focused.current = true;
        el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 3;
      }
    }
    before.current = { first, height: el.scrollHeight };
  }, [messages, focus]);

  // Campo crescendo, janela mudando de tamanho: quem está no fim continua no fim.
  useEffect(() => {
    const el = box.current;
    if (!el || !inner.current) return;
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
      before.current.height = el.scrollHeight;
    });
    ro.observe(el);
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);

  // Poucas mensagens na tela não geram rolagem: busca até encher.
  useEffect(() => {
    const el = box.current;
    if (el && hasMore && !loadingOlder && messages.length && el.scrollHeight <= el.clientHeight) onOlder?.();
    // Sem `loadingOlder` aqui de propósito: se a busca falhar, não tenta de novo sem parar.
  }, [messages, hasMore, onOlder]);

  const react = async (m: Message, name: string) => {
    const mine = !!me && m.reactions.some((r) => r.name === name && r.users.includes(me));
    try {
      await api.react(channel, m.ts, name, !mine);
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    }
  };
  const closePicker = useCallback(() => setPicker(null), []);
  const closeDelete = useCallback(() => setDeleting(null), []);

  return (
    <div className="messages-wrap">
      <div
        className="messages"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          stick.current = gap < 80;
          setAway(gap > 400);
          if (el.scrollTop < 300 && hasMore && !loadingOlder) onOlder?.();
        }}
      >
        <div className="messages-inner" ref={inner}>
          {!inThread && messages.length > 0 && (
            <div className="history-top">
              {loadingOlder ? (
                <span className="spinner" />
              ) : hasMore ? (
                <button className="link" onClick={onOlder}>
                  Carregar mensagens anteriores
                </button>
              ) : (
                "Este é o começo da conversa."
              )}
            </div>
          )}
          {!messages.length && <div className="history-top">Nenhuma mensagem por aqui ainda.</div>}
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || !sameDay(prev.ts, m.ts);
            const grouped =
              !newDay &&
              prev.user === m.user &&
              prev.bot_id === m.bot_id &&
              prev.username === m.username &&
              !SYSTEM.has(prev.subtype) &&
              parseFloat(m.ts) - parseFloat(prev.ts) < 300;
            const user = users[m.user];
            const name = m.username || user?.name || (m.bot_id ? "App" : m.user);
            const auto = /resposta automática/i.test(m.text) && m.user === me;
            const text = auto ? stripSignature(m.text) : m.text.trim() ? m.text : m.block_text;
            return (
              <div key={m.ts}>
                {newDay && (
                  <div className="day">
                    <span>{dayLabel(m.ts)}</span>
                  </div>
                )}
                {SYSTEM.has(m.subtype) ? (
                  <div className="system">{render(parse(m.text), names)}</div>
                ) : (
                  <article data-ts={m.ts} className={`msg ${m.ts === focus ? "focus" : ""} ${grouped ? "grouped" : ""} ${auto ? "auto" : ""}`}>
                    <div className="msg-gutter">
                      {grouped ? <span className="msg-time-hover">{time(m.ts)}</span> : <Avatar id={m.user || m.bot_id} name={name} url={user?.avatar} />}
                    </div>
                    <div className="msg-body">
                      {!grouped && (
                        <header>
                          <span className="msg-author">{name}</span>
                          {(user?.is_bot || m.bot_id) && <span className="tag">APP</span>}
                          {auto && (
                            <span className="tag ai">
                              <Icon name="bot" size={11} /> IA
                            </span>
                          )}
                          <span className="msg-time">{time(m.ts)}</span>
                        </header>
                      )}
                      {editing === m.ts && <MessageEditor channel={channel} message={m} onClose={() => setEditing(null)} />}
                      {editing !== m.ts && (text.trim() || !m.room) && (
                        <div className="msg-text">
                          {render(parse(text), names)}
                          {m.edited && <span className="edited"> (editado)</span>}
                        </div>
                      )}
                      {m.room && <HuddleCard room={m.room} channel={channel} />}
                      {m.attachments.map((a, k) => (
                        <Card key={k} a={a} names={names} />
                      ))}
                      {m.files.length > 0 && (
                        <div className="files">
                          {m.files.map((f) =>
                            isAudio(f) ? <FileAudio key={f.id} file={f} /> : f.thumb_360 ? <FileImage key={f.id} file={f} /> : <FileLink key={f.id} file={f} />,
                          )}
                        </div>
                      )}
                      {m.reactions.length > 0 && (
                        <div className="reactions">
                          {m.reactions.map((r) => (
                            <button
                              key={r.name}
                              className={`reaction ${me && r.users.includes(me) ? "mine" : ""}`}
                              title={r.users.map(names.user).join(", ")}
                              onClick={() => react(m, r.name)}
                            >
                              <Emoji name={r.name} /> <b>{r.count}</b>
                            </button>
                          ))}
                        </div>
                      )}
                      {!inThread && m.reply_count > 0 && (
                        <button className="thread-link" onClick={() => useApp.getState().openThread(m.ts)}>
                          <Icon name="thread" size={13} /> {m.reply_count} {m.reply_count === 1 ? "resposta" : "respostas"}
                        </button>
                      )}
                    </div>
                    <div className={`msg-actions ${picker?.ts === m.ts ? "open" : ""}`}>
                      {QUICK.map((n) => (
                        <button key={n} className="icon-btn" title="Reagir" aria-label={`Reagir com ${n}`} onClick={() => react(m, n)}>
                          <Emoji name={n} />
                        </button>
                      ))}
                      <button className="icon-btn" title="Outra reação" aria-label="Outra reação" onClick={(e) => setPicker({ ts: m.ts, at: e.currentTarget.getBoundingClientRect() })}>
                        <Icon name="smile" size={16} />
                      </button>
                      {!inThread && (
                        <button className="icon-btn" title="Responder na thread" aria-label="Responder na thread" onClick={() => useApp.getState().openThread(m.ts)}>
                          <Icon name="thread" size={16} />
                        </button>
                      )}
                      {canEdit(m, me) && (
                        <button className="icon-btn" title="Editar" aria-label="Editar mensagem" onClick={() => setEditing(m.ts)}>
                          <Icon name="edit" size={16} />
                        </button>
                      )}
                      {canDelete(m, me) && (
                        <button className="icon-btn" title="Apagar" aria-label="Apagar mensagem" onClick={() => setDeleting(m)}>
                          <Icon name="trash" size={16} />
                        </button>
                      )}
                    </div>
                  </article>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {/* Vendo o passado, quem leva ao presente é a barra acima do campo. */}
      {away && (inThread || !focus) && (
        <button className="to-end" onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight })}>
          <Icon name="arrowDown" size={14} /> Mais recentes
        </button>
      )}
      {deleting && <DeleteMessage channel={channel} message={deleting} onClose={closeDelete} />}
      {picker && (
        <EmojiPicker
          anchor={picker.at}
          onClose={closePicker}
          onPick={(n) => {
            const m = messages.find((x) => x.ts === picker.ts);
            setPicker(null);
            if (m) react(m, n);
          }}
        />
      )}
    </div>
  );
}

/** Cartão de app ou prévia de link. */
function Card({ a, names }: { a: Attachment; names: Names }) {
  if (!a.pretext && !a.title && !a.text) return null;
  const color = /^#?[0-9a-f]{6}$/i.test(a.color) ? `#${a.color.replace("#", "")}` : undefined;
  return (
    <>
      {a.pretext && <div className="msg-text">{render(parse(a.pretext), names)}</div>}
      {(a.title || a.text) && (
        <div className="card" style={{ borderLeftColor: color }}>
          {a.title &&
            (/^https?:/.test(a.title_link) ? (
              <a className="card-title" href={a.title_link} target="_blank" rel="noreferrer">
                {render(parse(a.title), names)}
              </a>
            ) : (
              <div className="card-title">{render(parse(a.title), names)}</div>
            ))}
          {a.text && <div className="msg-text">{render(parse(a.text), names)}</div>}
        </div>
      )}
    </>
  );
}

/** A marca vira a etiqueta "IA" no cabeçalho; não precisa repetir no texto. */
function stripSignature(text: string): string {
  return text.replace(/\n?🤖?\s*_?resposta automática_?\s*$/i, "");
}
