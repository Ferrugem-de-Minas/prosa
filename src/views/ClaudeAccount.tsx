import { useEffect, useState } from "react";
import { api, errorText } from "../api/commands";
import type { ClaudeStatus, Engine } from "../api/types";
import { Icon } from "../components/Icon";
import { useApp } from "../state/store";

/** Conta do Claude, como no Pauta: um botão que faz o login da sua assinatura. */
export function ClaudeAccount({ engine, onEngine, apiKey, onApiKey, hasKey }: {
  engine: Engine;
  onEngine: (e: Engine) => void;
  apiKey: string;
  onApiKey: (k: string) => void;
  hasKey: boolean;
}) {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.claudeStatus().then(setStatus).catch(() => {});
  }, []);
  useEffect(() => useApp.subscribe((s, prev) => {
    if (s.claude !== prev.claude && s.claude) {
      setStatus(s.claude);
      if (s.claude.logged_in) setLogin(null);
    }
  }), []);

  const connect = async () => {
    setBusy(true);
    try {
      setLogin(await api.claudeLoginStart());
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    try {
      await api.claudeLoginCode(code);
      setCode("");
      useApp.getState().notify("Código enviado. Conferindo o login…");
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    }
  };

  return (
    <>
      <div className="segmented">
        <button type="button" className={engine === "subscription" ? "on" : ""} onClick={() => onEngine("subscription")}>
          Minha assinatura do Claude
        </button>
        <button type="button" className={engine === "api" ? "on" : ""} onClick={() => onEngine("api")}>
          Chave da API
        </button>
      </div>

      {engine === "subscription" ? (
        <div className="claude-account">
          <div className="claude-line">
            <span className={`dot ${status?.logged_in ? "on" : "off"}`} />
            <b>{!status ? "Conferindo…" : !status.installed ? "Claude Code não instalado" : status.logged_in ? "Conectado" : "Não conectado"}</b>
            <span className="muted">{[status?.method, status?.email].filter(Boolean).join(" · ")}</span>
          </div>
          {status && !status.installed ? (
            <p className="muted small">
              O Prosa usa o Claude Code deste computador para entrar com a sua assinatura. Instale com{" "}
              <code>npm install -g @anthropic-ai/claude-code</code> e volte aqui.
            </p>
          ) : (
            <>
              <p className="muted small">Usa o mesmo login do Claude Code do terminal. As respostas contam no limite da sua assinatura.</p>
              <div className="button-row">
                <button className="primary" onClick={connect} disabled={busy || !status}>
                  <Icon name="key" size={14} /> {status?.logged_in ? "Entrar com outra conta" : "Conectar ao Claude"}
                </button>
                <button onClick={() => api.claudeStatus().then(setStatus)}>
                  <Icon name="refresh" size={14} /> Conferir
                </button>
              </div>
            </>
          )}
          {login && (
            <div className="claude-login">
              <p className="small">
                A página do Claude abriu no navegador. Se não abriu,{" "}
                <a href={login} target="_blank" rel="noreferrer">
                  clique aqui
                </a>
                . Se aparecer um código, cole:
              </p>
              <div className="input-row">
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código do Claude" spellCheck={false} />
                <button className="primary" onClick={sendCode} disabled={!code.trim()} style={{ width: "auto", padding: "0 14px" }}>
                  Enviar
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <label className="field">
          <span>Chave da API {hasKey && <em className="ok">· guardada no cofre</em>}</span>
          <input type="password" value={apiKey} onChange={(e) => onApiKey(e.target.value)} placeholder={hasKey ? "Deixe vazio para manter" : "sk-ant-…"} autoComplete="off" />
        </label>
      )}
    </>
  );
}
