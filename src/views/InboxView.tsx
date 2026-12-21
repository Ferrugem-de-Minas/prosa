import { useMemo, useState } from "react";
import type { InboxItem } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Emoji } from "../components/Emoji";
import { Icon, type IconName } from "../components/Icon";
import { ago, time } from "../lib/format";
import { byDay, context, filterInbox, TABS, unreadIn, type InboxTab } from "../lib/inbox";
import { parse, render, toText } from "../lib/mrkdwn";
import { useApp, useSelected } from "../state/store";
import { ChatView } from "./ChatView";
import { useNames } from "./MessageList";

const KIND_ICON: Record<InboxItem["kind"], IconName> = {
  direct: "user",
  mention: "at",
  thread_reply: "thread",
  reaction: "smile",
};

const EMPTY: Record<InboxTab, string> = {
  all: "Nada por aqui ainda. Menções, mensagens diretas, respostas nas suas threads e reações às suas mensagens aparecem aqui.",
  direct: "Nenhuma mensagem direta recente.",
  mention: "Ninguém mencionou você ainda.",
  thread_reply: "Ninguém respondeu às suas threads ainda.",
  reaction: "Ninguém reagiu às suas mensagens ainda.",
};

/** A atividade do Slack: a lista à esquerda e a conversa do item escolhido à direita. */
export function InboxView() {
  const items = useApp((s) => s.inbox);
  const selected = useSelected();
  const [tab, setTab] = useState<InboxTab>(() => (localStorage.getItem("prosa.atividade.aba") as InboxTab) || "all");
  const [onlyUnread, setOnlyUnread] = useState(() => localStorage.getItem("prosa.atividade.naolidas") === "1");
  const [active, setActive] = useState<string | null>(null);

  const shown = useMemo(() => filterInbox(items, tab, onlyUnread), [items, tab, onlyUnread]);
  const days = useMemo(() => byDay(shown), [shown]);
  const current = items.find((i) => i.id === active);
  const unread = unreadIn(items, "all");

  const pickTab = (t: InboxTab) => {
    localStorage.setItem("prosa.atividade.aba", t);
    setTab(t);
  };
  const toggleUnread = () => {
    localStorage.setItem("prosa.atividade.naolidas", onlyUnread ? "0" : "1");
    setOnlyUnread(!onlyUnread);
  };
  const open = (i: InboxItem) => {
    setActive(i.id);
    const st = useApp.getState();
    if (!i.read) st.readInbox([i.id]);
    if (!st.conversations.some((c) => c.id === i.channel)) {
      st.notify("Essa conversa não está mais na sua lista.", "error");
      return;
    }
    st.jump(i.channel, i.ts, i.thread_ts);
  };

  return (
    <div className={`inbox ${current ? "with-preview" : ""}`}>
      <section className="inbox-list" aria-label="Atividade">
        <header className="inbox-head">
          <h1>Atividade</h1>
          <button className="ghost small" disabled={!unread} onClick={() => useApp.getState().readInbox()} title="Marcar todas como lidas">
            <Icon name="check" size={14} /> Marcar todas como lidas
          </button>
        </header>
        <nav className="inbox-tabs" role="tablist" aria-label="Tipo de atividade">
          {TABS.map((t) => {
            const n = unreadIn(items, t.id);
            return (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => pickTab(t.id)}>
                {t.label}
                {n > 0 && <span className="inbox-count">{n}</span>}
              </button>
            );
          })}
        </nav>
        <div className="inbox-tools side-filter">
          <button aria-pressed={onlyUnread} onClick={toggleUnread}>
            Não lidas
          </button>
        </div>
        <div className="inbox-items">
          {!shown.length && (
            <div className="activity-empty">
              <Icon name="bell" size={28} />
              <p>{onlyUnread && filterInbox(items, tab, false).length ? "Tudo lido por aqui." : EMPTY[tab]}</p>
            </div>
          )}
          {days.map((d) => (
            <div key={d.day} className="inbox-day">
              <h2 className="inbox-day-label">{d.day}</h2>
              {d.items.map((i) => (
                <Item key={i.id} i={i} active={i.id === active} onOpen={() => open(i)} />
              ))}
            </div>
          ))}
        </div>
      </section>
      {current && (
        <section className="inbox-preview">
          {selected && selected.id === current.channel ? (
            <ChatView c={selected} />
          ) : (
            <div className="messages center">
              <span className="spinner" /> Carregando conversa…
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function Item({ i, active, onOpen }: { i: InboxItem; active: boolean; onOpen: () => void }) {
  const names = useNames();
  const user = useApp((s) => s.users[i.user]);
  const conversation = useApp((s) => s.conversations.find((c) => c.id === i.channel));
  const who = user?.name ?? (i.username || "App");
  const now = Date.now() / 1000;
  const when = now - i.at < 86400 ? ago(i.at, now) : time(String(i.at));
  const tokens = useMemo(() => parse(i.text), [i.text]);
  return (
    <div className={`inbox-item ${i.read ? "" : "unread"} ${active ? "active" : ""}`}>
      <button className="inbox-open" onClick={onOpen} title={toText(tokens, names).slice(0, 200)}>
        <span className="inbox-avatar">
          <Avatar id={i.user || i.username} name={who} url={user?.avatar} size={32} />
        </span>
        <span className="inbox-body">
          <span className="inbox-who">
            <strong>{who}</strong>
            {(user?.is_bot || (!i.user && i.username)) && <span className="inbox-app">APP</span>}
            <span className="inbox-time">{when}</span>
          </span>
          {i.kind === "reaction" ? (
            <span className="inbox-text">
              Reagiu com <Emoji name={i.reaction} /> {i.text ? <>a: <span className="inbox-quote">{toText(tokens, names)}</span></> : "à sua mensagem"}
            </span>
          ) : (
            <span className="inbox-text">{render(tokens, names)}</span>
          )}
          <span className="inbox-where">
            <Icon name={KIND_ICON[i.kind]} size={12} /> {context(i, conversation)}
          </span>
        </span>
      </button>
      {!i.read && (
        <button className="icon-btn inbox-mark" title="Marcar como lida" aria-label="Marcar como lida" onClick={() => useApp.getState().readInbox([i.id])}>
          <Icon name="check" size={14} />
        </button>
      )}
    </div>
  );
}
