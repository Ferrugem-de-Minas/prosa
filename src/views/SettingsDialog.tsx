import { useEffect, useState } from "react";
import { api, errorText } from "../api/commands";
import type { Diagnostics, SettingsView } from "../api/types";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { Toggle } from "../components/Toggle";
import { useApp } from "../state/store";
import { ClaudeAccount } from "./ClaudeAccount";

type Tab = "ia" | "geral" | "conta";

export function SettingsDialog() {
  const open = useApp((s) => s.settingsOpen);
  const current = useApp((s) => s.settings);
  if (!open || !current) return null;
  return <Dialog initial={current} />;
}

function Dialog({ initial }: { initial: SettingsView }) {
  const [s, setS] = useState(initial);
  const [tab, setTab] = useState<Tab>("ia");
  const [key, setKey] = useState("");
  const overview = useApp((st) => st.overview);
  const close = () => useApp.setState({ settingsOpen: false });
  const ai = (patch: Partial<SettingsView["ai"]>) => setS((x) => ({ ...x, ai: { ...x.ai, ...patch } }));

  const save = async () => {
    try {
      if (key.trim()) await api.setClaudeKey(key);
      const { launch_at_login, has_claude_key: _k, ...settings } = s;
      await api.saveSettings(settings, launch_at_login);
      await useApp.getState().refreshSettings();
      await useApp.getState().refreshOverview();
      useApp.getState().notify("Preferências salvas.");
      close();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    }
  };

  return (
    <Modal
      title="Preferências"
      icon="settings"
      onClose={close}
      width={620}
      footer={
        <>
          <span className="muted small">Prosa {overview?.version}</span>
          <span className="spacer" />
          <button onClick={close}>Cancelar</button>
          <button className="primary" onClick={save}>
            Salvar
          </button>
        </>
      }
    >
      <div className="tabs" role="tablist">
        {(
          [
            ["ia", "IA"],
            ["geral", "Geral"],
            ["conta", "Conta"],
          ] as [Tab, string][]
        ).map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "ia" && (
        <div className="tab-body">
          <div className="section-title">Conta do Claude</div>
          <ClaudeAccount
            engine={s.ai.engine}
            onEngine={(engine) => ai({ engine })}
            apiKey={key}
            onApiKey={setKey}
            hasKey={s.has_claude_key}
          />
          <label className="field">
            <span>Modelo</span>
            <input value={s.ai.model} onChange={(e) => ai({ model: e.target.value })} spellCheck={false} />
          </label>
          <label className="field">
            <span>Sobre você e como você escreve (vale para todas as conversas)</span>
            <textarea
              rows={4}
              value={s.ai.persona}
              maxLength={4000}
              onChange={(e) => ai({ persona: e.target.value })}
              placeholder="Ex.: Sou dev backend no time de pagamentos. Escrevo curto, informal, sem emoji. Em geral respondo em até 1h."
            />
          </label>

          <div className="section-title">Marca nas respostas automáticas</div>
          <div className="toggles">
            <Toggle
              checked={s.ai.signature_on}
              onChange={(v) => ai({ signature_on: v })}
              label="Mostrar que foi resposta automática"
              hint="Recomendado: quem recebe sabe que não foi você que escreveu."
            />
          </div>
          {s.ai.signature_on && (
            <label className="field">
              <span>Texto da marca</span>
              <input value={s.ai.signature} maxLength={80} onChange={(e) => ai({ signature: e.target.value })} />
            </label>
          )}

          <div className="section-title">Freios</div>
          <div className="grid">
            <label className="field">
              <span>Esperar antes de responder (s)</span>
              <input type="number" min={5} max={600} value={s.ai.delay_secs} onChange={(e) => ai({ delay_secs: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>Máximo por hora</span>
              <input type="number" min={1} max={200} value={s.ai.max_per_hour} onChange={(e) => ai({ max_per_hour: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>Seguidas sem você</span>
              <input type="number" min={1} max={20} value={s.ai.max_in_a_row} onChange={(e) => ai({ max_in_a_row: Number(e.target.value) })} />
            </label>
          </div>
          <div className="toggles">
            <Toggle
              checked={s.ai.channels_only_mentions}
              onChange={(v) => ai({ channels_only_mentions: v })}
              label="Em canais, só quando mencionarem você"
              hint="Em mensagens diretas e grupos, responde qualquer mensagem nova."
            />
            <Toggle checked={s.ai.paused} onChange={(v) => ai({ paused: v })} label="Pausar todas as respostas automáticas" hint="Também dá para pausar pela bandeja." />
          </div>
        </div>
      )}

      {tab === "geral" && (
        <div className="tab-body">
          <div className="toggles">
            <Toggle checked={s.launch_at_login} onChange={(v) => setS({ ...s, launch_at_login: v })} label="Iniciar com o sistema" hint="Abre na bandeja quando você entra no computador." />
            <Toggle checked={s.start_minimized} onChange={(v) => setS({ ...s, start_minimized: v })} label="Abrir minimizado na bandeja" />
            <Toggle checked={s.close_to_tray} onChange={(v) => setS({ ...s, close_to_tray: v })} label="Fechar para a bandeja" hint="Com a janela fechada, as respostas automáticas continuam." />
            <Toggle checked={s.notifications} onChange={(v) => setS({ ...s, notifications: v })} label="Notificações" hint="Mensagens diretas, menções e quando a IA precisa de você." />
            <Toggle checked={s.ring} onChange={(v) => setS({ ...s, ring: v })} label="Tocar quando chamarem para uma huddle" hint="Um toque curto enquanto o aviso da chamada estiver aberto." />
            <Toggle checked={s.raise_on_call} onChange={(v) => setS({ ...s, raise_on_call: v })} label="Trazer a janela para a frente nas chamadas" hint="Abre o Prosa por cima, mesmo se estiver minimizado ou na bandeja." />
          </div>
        </div>
      )}

      {tab === "conta" && <AccountTab />}
    </Modal>
  );
}

function AccountTab() {
  const overview = useApp((s) => s.overview);
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  useEffect(() => {
    api.diagnostics().then(setDiag).catch(() => {});
  }, []);
  const s = overview?.session;
  const unknown = Object.entries(diag?.unknown_events ?? {});

  const logout = async () => {
    if (!window.confirm(`Sair de ${s?.team_name}? A sessão é apagada deste computador.`)) return;
    try {
      await api.logout();
      useApp.setState({ settingsOpen: false, selectedId: null, messages: [] });
      await useApp.getState().refreshOverview();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    }
  };

  return (
    <div className="tab-body">
      {s && (
        <div className="account">
          <div>
            <strong>{s.team_name}</strong>
            <span className="muted small">
              {s.user_name} · {s.team_url.replace(/^https:\/\//, "").replace(/\/$/, "")}
            </span>
          </div>
          <button className="danger-link" onClick={logout}>
            <Icon name="logout" size={14} /> Sair
          </button>
        </div>
      )}
      {(overview?.accounts.length ?? 0) > 1 && (
        <>
          <div className="section-title">Outros workspaces</div>
          {overview!.accounts
            .filter((a) => a.team_id !== s?.team_id)
            .map((a) => (
              <div className="account" key={a.team_id}>
                <strong>{a.team_name}</strong>
                <button
                  onClick={async () => {
                    await api.switchAccount(a.team_id);
                    useApp.setState({ settingsOpen: false, selectedId: null, messages: [] });
                  }}
                >
                  Trocar
                </button>
              </div>
            ))}
        </>
      )}
      <button className="add-account" onClick={() => api.loginOpen()}>
        <Icon name="plus" size={14} /> Entrar em outro workspace
      </button>

      <div className="section-title">Diagnóstico</div>
      <p className="muted small">
        Eventos do Slack que esta versão ainda não conhece. Se aparecer algo aqui com frequência, a automanutenção do repositório abre uma correção.
      </p>
      {unknown.length ? (
        <ul className="diag">
          {unknown.map(([k, n]) => (
            <li key={k}>
              <code>{k}</code> × {n}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small ok-text">
          <Icon name="check" size={13} /> Nenhum evento desconhecido nesta sessão.
        </p>
      )}
    </div>
  );
}
