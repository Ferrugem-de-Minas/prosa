import { useState } from "react";
import { api, errorText } from "../api/commands";
import type { ConversationView } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { useApp } from "../state/store";
import { Composer } from "./Composer";
import { HuddleBanner } from "./Huddle";
import { MessageList } from "./MessageList";
import { ThreadPanel } from "./ThreadPanel";

export function ChatView({ c }: { c: ConversationView }) {
  const messages = useApp((s) => s.messages);
  const loading = useApp((s) => s.loading);
  const hasMore = useApp((s) => s.hasMore);
  const loadingOlder = useApp((s) => s.loadingOlder);
  const loadOlder = useApp((s) => s.loadOlder);
  const thread = useApp((s) => s.thread);
  const past = useApp((s) => s.past);
  const starred = useApp((s) => s.sections.some((x) => x.stars && x.channels.includes(c.id)));
  const user = useApp((s) => (c.kind === "direct" ? s.users[c.user] : undefined));
  const online = useApp((s) => (c.kind === "direct" && !user?.is_bot ? s.presence[c.user] : undefined));
  const placeholder = c.kind === "channel" ? `Mensagem em #${c.name}` : `Mensagem para ${c.name}`;

  return (
    <div className={`chat ${thread ? "with-thread" : ""}`}>
      <section className="chat-main">
        <header className="chat-head">
          <div className="chat-title">
            {c.kind === "direct" ? (
              <Avatar id={c.user} name={c.name} url={user?.avatar} size={28} online={online} />
            ) : (
              <span className="chat-icon">
                <Icon name={c.kind === "group" ? "user" : c.is_private ? "lock" : "hash"} size={16} />
              </span>
            )}
            <div className="chat-title-text">
              <h1>{c.name}</h1>
              {(online !== undefined || c.topic || user?.title) && (
                <p>
                  {online !== undefined && <span className={`chat-presence ${online ? "on" : ""}`}>{online ? "Ativo agora" : "Ausente"}</span>}
                  {online !== undefined && (c.topic || user?.title) && " · "}
                  {c.topic || user?.title}
                </p>
              )}
            </div>
          </div>
          <div className="chat-tools">
            <button
              className={`icon-btn ${starred ? "starred" : ""}`}
              title={starred ? "Tirar dos favoritos" : "Favoritar"}
              aria-label="Favorito"
              aria-pressed={starred}
              onClick={() => useApp.getState().toggleStar(c.id)}
            >
              <Icon name="star" size={17} />
            </button>
            <button className="icon-btn" title="Buscar nesta conversa (Ctrl+F)" aria-label="Buscar nesta conversa" onClick={() => useApp.setState({ search: { scope: c.id } })}>
              <Icon name="search" size={16} />
            </button>
            <AutoToggle c={c} />
          </div>
        </header>
        <HuddleBanner c={c} />
        {c.auto && <AutoBanner c={c} />}
        {loading ? (
          <div className="messages center">
            <span className="spinner" /> Carregando mensagens…
          </div>
        ) : (
          <MessageList key={`lista:${c.id}:${past ?? ""}`} focus={past ?? undefined} messages={messages} channel={c.id} hasMore={hasMore} loadingOlder={loadingOlder} onOlder={loadOlder} />
        )}
        {past && !loading && (
          <button className="past-bar" onClick={() => useApp.getState().backToPresent()}>
            Você está vendo mensagens antigas. <b>Ir para as mais recentes</b> <Icon name="arrowDown" size={13} />
          </button>
        )}
        <Composer key={`campo:${c.id}`} channel={c.id} placeholder={placeholder} />
      </section>
      {thread && <ThreadPanel key={`thread:${thread.ts}`} channel={c.id} />}
    </div>
  );
}

/** O botão liga e desliga das respostas automáticas, em toda conversa aberta. */
function AutoToggle({ c }: { c: ConversationView }) {
  const [busy, setBusy] = useState(false);
  const claudeReady = useApp((s) => s.overview?.claude_ready ?? false);

  const toggle = async () => {
    if (!c.auto && !claudeReady) {
      useApp.getState().notify("Conecte o Claude em Preferências > IA primeiro.", "error");
      useApp.setState({ settingsOpen: true });
      return;
    }
    setBusy(true);
    try {
      const rule = await api.getRule(c.id);
      await api.setRule(c.id, { ...rule, enabled: !c.auto });
      useApp.getState().upsertConversation({ ...c, auto: !c.auto });
      useApp.getState().notify(c.auto ? `Respostas automáticas desligadas em ${c.name}.` : `O Claude vai responder ${c.kind === "channel" ? "menções a você em" : ""} ${c.name}.`);
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auto-toggle">
      <label className={`auto-switch ${c.auto ? "on" : ""}`} title="O Claude responde por você nesta conversa">
        <Icon name="bot" size={15} />
        <span>Respostas automáticas</span>
        <input type="checkbox" role="switch" checked={c.auto} disabled={busy} onChange={toggle} />
        <span className="switch" aria-hidden="true" />
      </label>
      <button className="icon-btn" title="Instruções para esta conversa" aria-label="Instruções para esta conversa" onClick={() => useApp.setState({ ruleEditing: c.id })}>
        <Icon name="edit" size={15} />
      </button>
    </div>
  );
}

function AutoBanner({ c }: { c: ConversationView }) {
  const paused = useApp((s) => s.settings?.ai.paused ?? false);
  const delay = useApp((s) => s.settings?.ai.delay_secs ?? 20);
  const only = useApp((s) => s.settings?.ai.channels_only_mentions ?? true);
  return (
    <div className={`auto-banner ${paused ? "paused" : ""}`}>
      <Icon name={paused ? "pause" : "bot"} size={14} />
      {paused ? (
        <span>As respostas automáticas estão pausadas em todas as conversas.</span>
      ) : (
        <span>
          O Claude responde {c.kind === "channel" && only ? "quando mencionarem você" : "as mensagens novas"} depois de {delay}s, se você não
          responder antes. Escrever aqui não desliga.
        </span>
      )}
    </div>
  );
}
