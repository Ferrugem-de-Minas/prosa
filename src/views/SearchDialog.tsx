import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../api/commands";
import type { ConversationView, Hit, UserView } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { dayLabel, time } from "../lib/format";
import { parse, toText } from "../lib/mrkdwn";
import { searchConversations, searchPeople } from "../lib/search";
import { useApp } from "../state/store";
import { useNames } from "./MessageList";

interface Found {
  key: string;
  hits: Hit[];
  page: number;
  pages: number;
  loading: boolean;
  error: string;
}
const NOTHING: Found = { key: "", hits: [], page: 1, pages: 1, loading: false, error: "" };

/** Busca de tudo (Ctrl+K): conversas, pessoas e mensagens. Com `scope`, só naquela conversa (Ctrl+F). */
export function SearchDialog() {
  const search = useApp((s) => s.search);
  return search ? <Dialog key={search.scope ?? ""} scope={search.scope} /> : null;
}

function Dialog({ scope }: { scope: string | null }) {
  const conversations = useApp((s) => s.conversations);
  const users = useApp((s) => s.users);
  const names = useNames();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>(NOTHING);
  const [choice, setChoice] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const latest = useRef("");
  const q = query.trim();
  const inside = scope ? conversations.find((c) => c.id === scope) : undefined;
  const close = () => useApp.setState({ search: null });

  const people = useMemo(() => {
    if (scope || !q) return [];
    const recent = new Map(conversations.filter((c) => c.kind === "direct").map((c) => [c.user, parseFloat(c.last_ts || "0")]));
    return searchPeople(Object.values(users), q, recent);
  }, [scope, q, users, conversations]);
  // As diretas já aparecem como pessoas.
  const places = useMemo(
    () => (scope || !q ? [] : searchConversations(conversations.filter((c) => c.kind !== "direct"), q)),
    [scope, q, conversations],
  );

  const load = async (text: string, page: number) => {
    latest.current = text;
    setFound((f) => ({ ...(page === 1 ? NOTHING : f), key: text, loading: true, error: "" }));
    try {
      const r = await api.search(text, scope, page);
      if (latest.current !== text) return;
      setFound((f) => ({ key: text, hits: page === 1 ? r.hits : [...f.hits, ...r.hits], page, pages: r.pages, loading: false, error: "" }));
    } catch (e) {
      if (latest.current === text) setFound((f) => ({ ...f, loading: false, error: errorText(e) }));
    }
  };

  useEffect(() => {
    setChoice(0);
    latest.current = q;
    if (q.length < 2) {
      setFound(NOTHING);
      return;
    }
    setFound({ ...NOTHING, key: q, loading: true });
    const t = setTimeout(() => load(q, 1), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const openPlace = (c: ConversationView) => {
    close();
    useApp.getState().select(c.id);
  };
  const openPerson = (u: UserView) => {
    close();
    useApp.getState().openPerson(u.id);
  };
  const openHit = (h: Hit) => {
    if (!conversations.some((c) => c.id === h.channel)) {
      useApp.getState().notify("Você não participa desse canal. Entre nele pelo Slack para abrir aqui.", "error");
      return;
    }
    close();
    useApp.setState({ view: "chats" });
    useApp.getState().jump(h.channel, h.ts, h.thread_ts);
  };

  const actions = [...places.map((c) => () => openPlace(c)), ...people.map((u) => () => openPerson(u)), ...found.hits.map((h) => () => openHit(h))];
  const active = Math.min(choice, actions.length - 1);
  useEffect(() => {
    list.current?.querySelector(".found.on")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const item = (i: number, key: string, children: React.ReactNode, extra = "") => (
    <button key={key} role="option" aria-selected={i === active} className={`found ${extra} ${i === active ? "on" : ""}`} onMouseMove={() => i !== active && setChoice(i)} onClick={actions[i]}>
      {children}
    </button>
  );

  return (
    <div className="backdrop top" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal search-dialog" role="dialog" aria-modal="true" aria-label="Buscar">
        <div className="search-field">
          <Icon name="search" size={17} />
          {scope && (
            <button className="scope" title="Buscar em tudo" onClick={() => useApp.setState({ search: { scope: null } })}>
              {inside?.kind === "channel" ? "#" : ""}
              {inside?.name} <Icon name="x" size={11} />
            </button>
          )}
          <input
            autoFocus
            value={query}
            placeholder={scope ? "Buscar mensagens nesta conversa" : "Pessoas, canais e mensagens"}
            aria-label="Buscar"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "Enter") actions[active]?.();
              else if (e.key === "ArrowDown" && actions.length) {
                e.preventDefault();
                setChoice((active + 1) % actions.length);
              } else if (e.key === "ArrowUp" && actions.length) {
                e.preventDefault();
                setChoice((active + actions.length - 1) % actions.length);
              }
            }}
          />
        </div>
        <div className="search-results" ref={list} role="listbox">
          {places.length > 0 && <div className="found-head">Canais e grupos</div>}
          {places.map((c, i) =>
            item(
              i,
              c.id,
              <>
                <span className="row-icon">
                  <Icon name={c.kind === "group" ? "user" : c.is_private ? "lock" : "hash"} size={16} />
                </span>
                <b>{c.name}</b> <span className="found-extra">{c.topic}</span>
              </>,
            ),
          )}
          {people.length > 0 && <div className="found-head">Pessoas</div>}
          {people.map((u, i) =>
            item(
              places.length + i,
              u.id,
              <>
                <Avatar id={u.id} name={u.name} url={u.avatar} size={26} />
                <b>{u.name}</b>
                <span className="found-extra">{[u.real_name !== u.name && u.real_name, u.title, u.handle && `@${u.handle}`].filter(Boolean).join(" · ")}</span>
              </>,
            ),
          )}
          {q.length >= 2 && (
            <div className="found-head">
              Mensagens {found.loading && <span className="spinner" />}
            </div>
          )}
          {found.hits.map((h, i) => {
            const c = conversations.find((x) => x.id === h.channel);
            const author = users[h.user]?.name || h.username || "App";
            return item(
              places.length + people.length + i,
              `${h.channel}:${h.ts}`,
              <>
                <Avatar id={h.user || h.username} name={author} url={users[h.user]?.avatar} size={30} />
                <span className="found-body">
                  <span className="found-meta">
                    <b>{author}</b> {!scope && <span>{c ? `${c.kind === "channel" ? "#" : ""}${c.name}` : `#${h.channel_name}`}</span>}
                    {h.thread_ts && h.thread_ts !== h.ts && <span>na thread</span>}
                    <span>
                      {dayLabel(h.ts)} {time(h.ts)}
                    </span>
                  </span>
                  <span className="found-text">
                    <Marked text={toText(parse(h.text), names)} query={q} />
                  </span>
                </span>
              </>,
              "hit",
            );
          })}
          {found.error && <p className="side-empty">{found.error}</p>}
          {!found.loading && !found.error && q.length >= 2 && found.hits.length === 0 && <p className="side-empty">Nenhuma mensagem com “{q}”.</p>}
          {!found.loading && found.hits.length > 0 && found.page < found.pages && (
            <button className="link more-hits" onClick={() => load(q, found.page + 1)}>
              Mostrar mais mensagens
            </button>
          )}
          {!q && (
            <p className="side-empty">
              Nas mensagens, valem os filtros do Slack: <code>from:@ana</code>, <code>after:2026-12-01</code>, <code>has:link</code>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Destaca as palavras buscadas. */
function Marked({ text, query }: { text: string; query: string }) {
  const parts = query.split(/\s+/).filter((w) => w.length > 1 && !w.includes(":"));
  if (!parts.length) return <>{text}</>;
  const re = new RegExp(`(${parts.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))}</>;
}
