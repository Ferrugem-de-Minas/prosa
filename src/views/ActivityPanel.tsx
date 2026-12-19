import type { Activity, ActivityKind } from "../api/types";
import { Icon, type IconName } from "../components/Icon";
import { ago } from "../lib/format";
import { useApp } from "../state/store";

const KIND: Record<ActivityKind, { label: string; icon: IconName }> = {
  replied: { label: "Respondeu", icon: "send" },
  skipped: { label: "Não precisou responder", icon: "check" },
  needs_you: { label: "Precisa de você", icon: "hand" },
  blocked: { label: "Freio acionado", icon: "pause" },
  error: { label: "Erro", icon: "alert" },
};

export function ActivityPanel() {
  const activity = useApp((s) => s.activity);
  return (
    <aside className="activity">
      <header className="thread-head">
        <div>
          <h2>Atividade da IA</h2>
          <p>Tudo o que o Claude fez ou deixou de fazer</p>
        </div>
        <button className="icon-btn" onClick={() => useApp.setState({ panel: null })} aria-label="Fechar">
          <Icon name="x" size={15} />
        </button>
      </header>
      <div className="activity-list">
        {activity.length === 0 && (
          <div className="activity-empty">
            <Icon name="bot" size={28} />
            <p>Nada ainda. Ligue as respostas automáticas numa conversa pelo botão no topo dela.</p>
          </div>
        )}
        {activity.map((a, i) => (
          <Item key={`${a.at}-${i}`} a={a} />
        ))}
      </div>
    </aside>
  );
}

function Item({ a }: { a: Activity }) {
  const k = KIND[a.kind];
  return (
    <button className={`act ${a.kind}`} onClick={() => useApp.getState().select(a.conversation)}>
      <span className="act-icon">
        <Icon name={k.icon} size={14} />
      </span>
      <span className="act-body">
        <span className="act-head">
          <strong>{k.label}</strong> · {a.conversation_name}
          <span className="act-time">{ago(a.at)}</span>
        </span>
        {a.incoming && <span className="act-in">“{a.incoming}”</span>}
        {a.reply && <span className="act-out">{a.reply}</span>}
        {a.reason && <span className="act-reason">{a.reason}</span>}
      </span>
    </button>
  );
}
