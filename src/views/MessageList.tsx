import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { Message } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { emoji } from "../lib/emoji";
import { dayLabel, sameDay, time } from "../lib/format";
import { parse, render, type Names } from "../lib/mrkdwn";
import { useApp } from "../state/store";

const SYSTEM = new Set(["channel_join", "channel_leave", "channel_topic", "channel_purpose", "channel_name", "group_join", "group_leave"]);

export function useNames(): Names {
  const users = useApp((s) => s.users);
  const conversations = useApp((s) => s.conversations);
  return useMemo(
    () => ({
      user: (id: string) => users[id]?.name ?? id,
      channel: (id: string) => conversations.find((c) => c.id === id)?.name ?? id,
    }),
    [users, conversations],
  );
}

/** Mensagens agrupadas: mesmo autor em menos de 5 minutos não repete nome e foto. */
export function MessageList({ messages, inThread = false, channel }: { messages: Message[]; inThread?: boolean; channel: string }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const names = useNames();
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.overview?.session?.user_id);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  useEffect(() => {
    stick.current = true;
  }, [channel]);

  return (
    <div
      className="messages"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      <div className="messages-inner">
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || !sameDay(prev.ts, m.ts);
          const grouped =
            !newDay && prev && prev.user === m.user && !SYSTEM.has(prev.subtype) && parseFloat(m.ts) - parseFloat(prev.ts) < 300;
          const user = users[m.user];
          const name = user?.name ?? (m.username || (m.bot_id ? "App" : m.user));
          const auto = /resposta automática/i.test(m.text) && m.user === me;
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
                <article className={`msg ${grouped ? "grouped" : ""} ${auto ? "auto" : ""}`}>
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
                    <div className="msg-text">
                      {render(parse(auto ? stripSignature(m.text) : m.text), names)}
                      {m.edited && <span className="edited"> (editado)</span>}
                    </div>
                    {m.files.length > 0 && (
                      <div className="files">
                        {m.files.map((f) => (
                          <a key={f.id} className="file" href={f.permalink} target="_blank" rel="noreferrer">
                            <Icon name="file" size={14} /> {f.title || f.name}
                          </a>
                        ))}
                      </div>
                    )}
                    {m.reactions.length > 0 && (
                      <div className="reactions">
                        {m.reactions.map((r) => (
                          <span key={r.name} className={`reaction ${me && r.users.includes(me) ? "mine" : ""}`} title={r.users.map(names.user).join(", ")}>
                            {emoji(r.name) ?? `:${r.name}:`} <b>{r.count}</b>
                          </span>
                        ))}
                      </div>
                    )}
                    {!inThread && m.reply_count > 0 && (
                      <button className="thread-link" onClick={() => useApp.getState().openThread(m.ts)}>
                        <Icon name="thread" size={13} /> {m.reply_count} {m.reply_count === 1 ? "resposta" : "respostas"}
                      </button>
                    )}
                  </div>
                  {!inThread && (
                    <div className="msg-actions">
                      <button className="icon-btn" title="Responder na thread" aria-label="Responder na thread" onClick={() => useApp.getState().openThread(m.ts)}>
                        <Icon name="thread" size={14} />
                      </button>
                    </div>
                  )}
                </article>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A marca vira a etiqueta "IA" no cabeçalho; não precisa repetir no texto. */
function stripSignature(text: string): string {
  return text.replace(/\n?🤖?\s*_?resposta automática_?\s*$/i, "");
}
