import { useMemo, useState } from "react";
import { api, errorText } from "../api/commands";
import type { ConversationView } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { Logo } from "../components/Logo";
import { McpButton } from "../mcp/McpPanel";
import { useApp } from "../state/store";

export function Sidebar() {
  const overview = useApp((s) => s.overview);
  const conversations = useApp((s) => s.conversations);
  const sections = useApp((s) => s.sections);
  const unseen = useApp((s) => s.unseenActivity);
  const view = useApp((s) => s.view);
  const inboxUnread = useApp((s) => s.inbox.filter((i) => !i.read).length);
  const panel = useApp((s) => s.panel);
  const settings = useApp((s) => s.settings);
  const paused = settings?.ai.paused ?? false;

  const users = useApp((s) => s.users);
  const selectedId = useApp((s) => s.selectedId);
  const [onlyUnread, setOnlyUnread] = useState(false);

  const { own, channels, directs, empty, autoCount } = useMemo(() => {
    const list = conversations.filter((c) => {
      if (c.id === selectedId || c.unread > 0) return true;
      // Diretas com quem já saiu da empresa só aparecem na busca.
      return !onlyUnread && !(c.kind === "direct" && users[c.user]?.deleted);
    });
    // Cada conversa aparece uma vez, como no Slack: favoritos, depois as suas seções, depois o resto.
    const placed = new Set<string>();
    const own = sections.map((s) => {
      const items = list.filter((c) => s.channels.includes(c.id) && !placed.has(c.id)).sort((a, b) => a.name.localeCompare(b.name));
      items.forEach((c) => placed.add(c.id));
      return { name: s.name, items };
    });
    const rest = list.filter((c) => !placed.has(c.id));
    const channels = rest.filter((c) => c.kind === "channel").sort((a, b) => a.name.localeCompare(b.name));
    const directs = rest
      .filter((c) => c.kind !== "channel")
      .sort((a, b) => parseFloat(b.last_ts || "0") - parseFloat(a.last_ts || "0") || a.name.localeCompare(b.name));
    return { own, channels, directs, empty: !list.length, autoCount: conversations.filter((c) => c.auto).length };
  }, [conversations, sections, users, selectedId, onlyUnread]);

  const togglePause = async () => {
    try {
      await api.setPaused(!paused);
      await useApp.getState().refreshSettings();
      useApp.getState().notify(paused ? "Respostas automáticas retomadas." : "Todas as respostas automáticas pausadas.");
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    }
  };

  const conn = overview?.connection.state;
  return (
    <nav className="sidebar" aria-label="Conversas">
      <header className="team">
        <Logo size={30} />
        <div className="team-text">
          <div className="team-name">{overview?.session?.team_name ?? "Prosa"}</div>
          <div className={`team-status ${conn}`}>
            <span className="dot" />
            {conn === "online" ? "Conectado" : conn === "reconnecting" ? "Reconectando…" : "Conectando…"}
          </div>
        </div>
      </header>

      <button className="search" onClick={() => useApp.setState({ search: { scope: null } })}>
        <Icon name="search" size={14} />
        <span>Buscar pessoas, canais…</span>
        <kbd>Ctrl K</kbd>
      </button>
      <button className={`side-nav ${view === "inbox" ? "active" : ""}`} onClick={() => useApp.setState({ view: view === "inbox" ? "chats" : "inbox" })} aria-pressed={view === "inbox"}>
        <Icon name="bell" size={15} /> Atividade
        {inboxUnread > 0 && <span className="badge">{inboxUnread > 99 ? "99+" : inboxUnread}</span>}
      </button>
      <div className="side-filter" role="group" aria-label="Filtrar conversas">
        <button aria-pressed={!onlyUnread} onClick={() => setOnlyUnread(false)}>
          Todas
        </button>
        <button aria-pressed={onlyUnread} onClick={() => setOnlyUnread(true)}>
          Não lidas
        </button>
      </div>

      {autoCount > 0 && (
        <div className={`autopilot ${paused ? "paused" : "on"}`}>
          <span className="autopilot-icon">
            <Icon name="bot" size={16} />
          </span>
          <span className="autopilot-text">
            <strong>{paused ? "IA pausada" : "IA respondendo"}</strong>
            <span>
              {autoCount === 1 ? "em 1 conversa" : `em ${autoCount} conversas`}
            </span>
          </span>
          <button className="icon-btn" onClick={togglePause} title={paused ? "Retomar" : "Pausar tudo"} aria-label={paused ? "Retomar" : "Pausar tudo"}>
            <Icon name={paused ? "play" : "pause"} size={14} />
          </button>
        </div>
      )}

      <div className="lists">
        {own.map((s, i) => (
          <Section key={`${i}:${s.name}`} title={s.name} items={s.items} />
        ))}
        <Section title="Canais" items={channels} />
        <Section title="Mensagens diretas" items={directs} limit={20} />
        {conversations.length > 0 && empty && <p className="side-empty">Tudo lido por aqui.</p>}
      </div>

      <footer className="side-foot">
        <button
          className={`side-link ${panel === "activity" ? "active" : ""}`}
          onClick={() => useApp.setState({ panel: panel === "activity" ? null : "activity", unseenActivity: 0 })}
        >
          <Icon name="activity" size={15} /> Atividade da IA
          {unseen > 0 && <span className="badge">{unseen}</span>}
        </button>
        <McpButton className="side-link" />
        <button className="side-link" onClick={() => useApp.setState({ settingsOpen: true })}>
          <Icon name="settings" size={15} /> Preferências
        </button>
      </footer>
    </nav>
  );
}

/** Seção que recolhe. Recolhida ou cortada em `limit`, nunca esconde não lidas nem a aberta. */
function Section({ title, items, limit = Infinity }: { title: string; items: ConversationView[]; limit?: number }) {
  const key = `prosa.recolhida.${title}`;
  const [closed, setClosed] = useState(() => localStorage.getItem(key) === "1");
  const [all, setAll] = useState(false);
  const selectedId = useApp((s) => s.selectedId);
  if (!items.length) return null;
  const toggle = () => {
    localStorage.setItem(key, closed ? "0" : "1");
    setClosed(!closed);
  };
  const shown = items.filter((c, i) => (!closed && (all || i < limit)) || c.unread > 0 || c.id === selectedId);
  return (
    <section className="section">
      <button className={`section-head ${closed ? "closed" : ""}`} onClick={toggle} aria-expanded={!closed}>
        <Icon name="chevron" size={12} /> {title}
      </button>
      <ul>
        {shown.map((c) => (
          <Row key={c.id} c={c} />
        ))}
      </ul>
      {!closed && items.length > limit && (
        <button className="row more" onClick={() => setAll(!all)}>
          {all ? "Mostrar menos" : `Mostrar todas (${items.length})`}
        </button>
      )}
    </section>
  );
}

function Row({ c }: { c: ConversationView }) {
  const selected = useApp((s) => s.view === "chats" && s.selectedId === c.id);
  const user = useApp((s) => (c.kind === "direct" ? s.users[c.user] : undefined));
  const online = useApp((s) => (c.kind === "direct" && !user?.is_bot ? s.presence[c.user] : undefined));
  const unread = c.unread > 0;
  return (
    <li>
      <button className={`row ${selected ? "active" : ""} ${unread ? "unread" : ""}`} onClick={() => useApp.getState().select(c.id)}>
        <span className="row-icon">
          {c.kind === "direct" ? (
            <Avatar id={c.user} name={c.name} url={user?.avatar} size={20} online={online} />
          ) : c.kind === "group" ? (
            <span className="group-count">{c.name.split(",").length}</span>
          ) : (
            <Icon name={c.is_private ? "lock" : "hash"} size={15} />
          )}
        </span>
        <span className="row-name">{c.name}</span>
        {c.huddle && (
          <span className="row-huddle" title={`Huddle em andamento (${c.huddle.participants.length} ${c.huddle.participants.length === 1 ? "pessoa" : "pessoas"})`}>
            <Icon name="headphones" size={13} />
          </span>
        )}
        {c.auto && (
          <span className="row-bot" title="Respostas automáticas ligadas">
            <Icon name="bot" size={13} />
          </span>
        )}
        {c.mentions > 0 ? <span className="badge">{c.mentions}</span> : null}
      </button>
    </li>
  );
}
