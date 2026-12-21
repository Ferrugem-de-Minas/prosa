import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { api, errorText } from "./api/commands";
import type { Activity, ClaudeStatus, Connection, ConversationView, Message, Ring } from "./api/types";
import { Icon } from "./components/Icon";
import { setCustomEmoji } from "./lib/emoji";
import { McpHost } from "./mcp/McpHost";
import { useApp, useSelected } from "./state/store";
import { ActivityPanel } from "./views/ActivityPanel";
import { ChatView } from "./views/ChatView";
import { InboxView } from "./views/InboxView";
import { IncomingCall } from "./views/Huddle";
import { LoginView } from "./views/LoginView";
import { RuleDialog } from "./views/RuleDialog";
import { SearchDialog } from "./views/SearchDialog";
import { SettingsDialog } from "./views/SettingsDialog";
import { Sidebar } from "./views/Sidebar";
import { Welcome } from "./views/Welcome";

let started = false;

async function init() {
  const st = useApp.getState();
  useApp.setState({ bootError: null });
  try {
    await st.refreshOverview();
    await st.refreshSettings();
    if (useApp.getState().overview?.connection.state !== "signed_out") await st.loadWorkspace();
    loadEmoji();
    if (useApp.getState().overview?.connection.state === "online") st.loadSections();
  } catch (e) {
    // Sem a visão geral não há o que mostrar: a tela de início explica e deixa tentar de novo.
    if (!useApp.getState().overview) useApp.setState({ bootError: errorText(e) });
    else st.notify(errorText(e), "error");
  }
}

let sectionsTimer: ReturnType<typeof setTimeout> | undefined;
let emojiTeam = "";

/** Emojis próprios do workspace, uma vez por conta. Sem eles aparece o :nome:. */
async function loadEmoji() {
  const team = useApp.getState().overview?.session?.team_id;
  if (!team || team === emojiTeam) return;
  emojiTeam = team;
  try {
    setCustomEmoji(await api.emoji());
    useApp.setState((s) => ({ messages: [...s.messages] }));
  } catch {
    emojiTeam = "";
  }
}

/** Avisa o Slack que você viu o que chegou na conversa aberta, se a janela está em foco. */
function markSeen(channel: string | null) {
  const { selectedId, messages, past } = useApp.getState();
  const last = messages[messages.length - 1];
  if (channel && !past && channel === selectedId && last && document.hasFocus()) api.markRead(channel, last.ts).catch(() => {});
}

export default function App() {
  const overview = useApp((s) => s.overview);
  const selected = useSelected();
  const panel = useApp((s) => s.panel);
  const view = useApp((s) => s.view);

  useEffect(() => {
    const s = () => useApp.getState();
    const unlisten = [
      listen<Connection>("slack-connection", (e) => {
        useApp.setState((st) => ({ overview: st.overview && { ...st.overview, connection: e.payload } }));
        if (e.payload.state === "online") {
          s().refreshOverview();
          s().loadSections();
        }
        if (e.payload.state === "signed_out") s().refreshOverview();
      }),
      listen("conversations-changed", () => {
        s().refreshOverview();
        s().loadWorkspace();
        loadEmoji();
      }),
      listen<ConversationView>("conversation-updated", (e) => s().upsertConversation(e.payload)),
      listen<{ channel: string; message: Message }>("slack-message", (e) => {
        s().onMessage(e.payload.channel, e.payload.message);
        if (e.payload.message.user !== s().overview?.session?.user_id) markSeen(e.payload.channel);
      }),
      listen<{ channel: string; message: Message }>("slack-changed", (e) => s().onChanged(e.payload.channel, e.payload.message)),
      listen<{ channel: string; ts: string }>("slack-deleted", (e) => s().onDeleted(e.payload.channel, e.payload.ts)),
      listen<{ channel: string; ts: string; user: string; name: string; added: boolean }>("slack-reaction", (e) =>
        s().onReaction(e.payload.channel, e.payload.ts, e.payload.user, e.payload.name, e.payload.added),
      ),
      listen<{ users: string[]; active: boolean }>("slack-presence", (e) =>
        useApp.setState((st) => ({ presence: { ...st.presence, ...Object.fromEntries(e.payload.users.map((u) => [u, e.payload.active])) } })),
      ),
      listen<{ channel: string; user: string }>("slack-typing", (e) => {
        const { channel, user } = e.payload;
        useApp.setState((st) => ({ typing: { ...st.typing, [channel]: { user, until: Date.now() + 5000 } } }));
        setTimeout(() => {
          useApp.setState((st) => {
            const t = { ...st.typing };
            if (t[channel] && t[channel].until <= Date.now()) delete t[channel];
            return { typing: t };
          });
        }, 5200);
      }),
      listen("sections-changed", () => {
        clearTimeout(sectionsTimer);
        sectionsTimer = setTimeout(() => s().loadSections(), 800);
      }),
      listen<Ring>("huddle-ringing", (e) => useApp.setState({ ringing: e.payload })),
      listen<{ channel: string; room: string }>("huddle-ring-stop", (e) => {
        const r = s().ringing;
        const { channel, room } = e.payload;
        // Sem conversa nem huddle no aviso, vale para a chamada que estiver tocando.
        if (r && ((!channel && !room) || r.channel === channel || (room && r.room === room))) useApp.setState({ ringing: null });
      }),
      listen<Activity>("ai-activity", (e) => s().onActivity(e.payload)),
      listen("inbox-changed", () => s().loadInbox()),
      listen("settings-changed", () => s().refreshSettings()),
      listen<ClaudeStatus>("claude-changed", (e) => {
        useApp.setState({ claude: e.payload });
        s().refreshOverview();
        if (e.payload.logged_in) s().notify(`Claude conectado${e.payload.email ? ` (${e.payload.email})` : ""}.`);
      }),
      listen<string>("login-failed", (e) => s().notify(e.payload, "error")),
      listen("signed-in", () => s().notify("Pronto, você entrou no Slack.")),
    ];
    if (!started) {
      started = true;
      init();
    }
    const onFocus = () => markSeen(s().selectedId);
    const onKey = (e: KeyboardEvent) => {
      const key = e.ctrlKey || e.metaKey ? e.key.toLowerCase() : "";
      if ((key !== "k" && key !== "f") || s().overview?.connection.state === "signed_out") return;
      e.preventDefault();
      useApp.setState({ search: { scope: key === "f" ? s().selectedId : null } });
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKey);
      unlisten.forEach((p) => p.then((f) => f()));
    };
  }, []);

  if (!overview) return <Boot />;
  if (overview.connection.state === "signed_out") {
    return (
      <>
        <LoginView />
        <McpHost />
        <Toast />
      </>
    );
  }

  return (
    <div className={`app ${panel ? "with-panel" : ""}`}>
      <Sidebar />
      <main className="main">
        {overview.connection.state === "reconnecting" && (
          <div className="offline">
            <Icon name="wifiOff" size={14} /> Sem conexão com o Slack. Tentando de novo… {overview.connection.message && <span className="muted">({overview.connection.message})</span>}
            <button className="link" onClick={() => api.reconnect().catch(() => {})}>
              Tentar agora
            </button>
          </div>
        )}
        {view === "inbox" ? <InboxView /> : selected ? <ChatView c={selected} /> : <Welcome />}
      </main>
      {panel === "activity" && <ActivityPanel />}
      <RuleDialog />
      <SearchDialog />
      <SettingsDialog />
      <McpHost />
      <IncomingCall />
      <Toast />
    </div>
  );

}

function Toast() {
  const toast = useApp((s) => s.toast);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.tone}`} role="status">
      <Icon name={toast.tone === "error" ? "alert" : "check"} size={16} />
      {toast.text}
    </div>
  );
}

function Boot() {
  const error = useApp((s) => s.bootError);
  return (
    <div className="boot">
      {error && (
        <div className="boot-error">
          <Icon name="alert" size={22} />
          <p>O Prosa não conseguiu iniciar: {error}</p>
          <button className="primary" onClick={() => init()}>
            Tentar de novo
          </button>
        </div>
      )}
    </div>
  );
}
