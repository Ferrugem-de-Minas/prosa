import { useState } from "react";
import { api, errorText } from "../api/commands";
import { Icon } from "../components/Icon";
import { Logo } from "../components/Logo";
import { useApp } from "../state/store";

export function LoginView() {
  const overview = useApp((s) => s.overview);
  const [manual, setManual] = useState(false);
  const [token, setToken] = useState("");
  const [cookie, setCookie] = useState("");
  const [busy, setBusy] = useState(false);
  const msg = overview?.connection.message;

  const enter = async () => {
    try {
      await api.loginOpen();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.loginManual(token, cookie);
      await useApp.getState().refreshOverview();
    } catch (err) {
      useApp.getState().notify(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-card">
        <Logo size={72} />
        <h1>Prosa</h1>
        <p className="login-sub">O Slack, leve, com o Claude ajudando a responder.</p>
        {msg && (
          <p className="login-msg">
            <Icon name="alert" size={14} /> {msg}
          </p>
        )}
        <button className="primary large" onClick={enter}>
          Entrar no Slack
        </button>
        <p className="login-note">
          Abre a página de login do próprio Slack. Entre como sempre, com o SSO da empresa se for o caso. A sessão fica no cofre de senhas deste computador.
        </p>
        <button className="link" onClick={() => setManual(!manual)}>
          {manual ? "Esconder" : "Avançado: colar token e cookie"}
        </button>
        {manual && (
          <form className="manual" onSubmit={submit}>
            <label className="field">
              <span>Token (xoxc-…)</span>
              <input value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} autoComplete="off" />
            </label>
            <label className="field">
              <span>Cookie d (xoxd-…)</span>
              <input type="password" value={cookie} onChange={(e) => setCookie(e.target.value)} autoComplete="off" />
            </label>
            <button className="primary" disabled={busy || !token || !cookie}>
              {busy ? "Entrando…" : "Entrar"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
