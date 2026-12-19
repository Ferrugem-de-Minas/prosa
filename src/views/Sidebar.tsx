import { useMemo } from "react";
import { api, errorText } from "../api/commands";
import type { ConversationView } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { Logo } from "../components/Logo";
import { useApp } from "../state/store";

export function Sidebar() {
  const overview = useApp((s) => s.overview);
  const conversations = useApp((s) => s.conversations);
  const filter = useApp((s) => s.filter);
  const unseen = useApp((s) => s.unseenActivity);
  const panel = useApp((s) => s.panel);
  const settings = useApp((s) => s.settings);
  const paused = settings?.ai.paused ?? false;

  const { channels, directs, autoCount } = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = f ? conversations.filter((c) => c.name.toLowerCase().includes(f)) : conversations;
    const channels = list.filter((c) => c.kind === "channel").sort((a, b) => a.name.localeCompare(b.name));
    const directs = list
      .filter((c) => c.kind !== "channel")
      .sort((a, b) => parseFloat(b.last_ts || "0") - parseFloat(a.last_ts || "0") || a.name.localeCompare(b.name));
    return { channels, directs, autoCount: conversations.filter((c) => c.auto).length };
  }, [conversations, filter]);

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

      <label className="search">
        <Icon name="search" size={14} />
        <input
          placeholder="Buscar conversa"
          value={filter}
          onChange={(e) => useApp.setState({ filter: e.target.value })}
          spellCheck={false}
        />
      </label>

      <div className={`autopilot ${paused ? "paused" : autoCount ? "on" : ""}`}>
        <span className="autopilot-icon">
          <Icon name="bot" size={16} />
        </span>
        <span className="autopilot-text">
          <strong>{paused ? "IA pausada" : autoCount ? "IA respondendo" : "IA desligada"}</strong>
          <span>
            {autoCount === 0 ? "Ligue numa conversa" : autoCount === 1 ? "em 1 conversa" : `em ${autoCount} conversas`}
          </span>
        </span>
        {autoCount > 0 && (
          <button className="icon-btn" onClick={togglePause} title={paused ? "Retomar" : "Pausar tudo"} aria-label={paused ? "Retomar" : "Pausar tudo"}>
            <Icon name={paused ? "play" : "pause"} size={14} />
          </button>
        )}
      </div>

      <div className="lists">
        <Section title="Canais" items={channels} />
        <Section title="Mensagens diretas" items={directs} />
        {conversations.length > 0 && channels.length + directs.length === 0 && <p className="side-empty">Nada com “{filter}”.</p>}
      </div>

      <footer className="side-foot">
        <button
          className={`side-link ${panel === "activity" ? "active" : ""}`}
          onClick={() => useApp.setState({ panel: panel === "activity" ? null : "activity", unseenActivity: 0 })}
        >
          <Icon name="activity" size={15} /> Atividade da IA
          {unseen > 0 && <span className="badge">{unseen}</span>}
        </button>
        <button className="side-link" onClick={() => useApp.setState({ settingsOpen: true })}>
          <Icon name="settings" size={15} /> Preferências
        </button>
      </footer>
    </nav>
  );
}

function Section({ title, items }: { title: string; items: ConversationView[] }) {
  if (!items.length) return null;
  return (
    <section className="section">
      <div className="section-head">{title}</div>
      <ul>
        {items.map((c) => (
          <Row key={c.id} c={c} />
        ))}
      </ul>
    </section>
  );
}

function Row({ c }: { c: ConversationView }) {
  const selected = useApp((s) => s.selectedId === c.id);
  const user = useApp((s) => (c.kind === "direct" ? s.users[c.user] : undefined));
  const unread = c.unread > 0;
  return (
    <li>
      <button className={`row ${selected ? "active" : ""} ${unread ? "unread" : ""}`} onClick={() => useApp.getState().select(c.id)}>
        <span className="row-icon">
          {c.kind === "direct" ? (
            <Avatar id={c.user} name={c.name} url={user?.avatar} size={20} />
          ) : c.kind === "group" ? (
            <span className="group-count">{c.name.split(",").length}</span>
          ) : (
            <Icon name={c.is_private ? "lock" : "hash"} size={15} />
          )}
        </span>
        <span className="row-name">{c.name}</span>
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
