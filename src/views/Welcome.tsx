import { Icon } from "../components/Icon";
import { Logo } from "../components/Logo";
import { useApp } from "../state/store";

export function Welcome() {
  const ready = useApp((s) => s.overview?.claude_ready);
  const name = useApp((s) => s.overview?.session?.team_name);
  return (
    <div className="welcome">
      <Logo size={64} />
      <h1>Bem-vindo{name ? ` ao ${name}` : ""}</h1>
      <p>Escolha uma conversa à esquerda.</p>
      <ul className="tips">
        <li>
          <Icon name="bot" size={16} />
          <span>
            <b>Respostas automáticas:</b> o botão no topo de cada conversa liga o Claude só nela.
          </span>
        </li>
        <li>
          <Icon name="sparkle" size={16} />
          <span>
            <b>Sugerir:</b> o Claude escreve um rascunho no campo de mensagem; você revisa e envia.
          </span>
        </li>
        <li>
          <Icon name="activity" size={16} />
          <span>
            <b>Atividade da IA:</b> tudo o que ele respondeu, deixou passar ou deixou para você.
          </span>
        </li>
      </ul>
      {!ready && (
        <button className="primary" onClick={() => useApp.setState({ settingsOpen: true })}>
          <Icon name="settings" size={14} /> Configurar o Claude
        </button>
      )}
    </div>
  );
}
