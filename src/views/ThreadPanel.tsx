import { Icon } from "../components/Icon";
import { useApp } from "../state/store";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";

export function ThreadPanel({ channel }: { channel: string }) {
  const thread = useApp((s) => s.thread);
  if (!thread) return null;
  return (
    <aside className="thread">
      <header className="thread-head">
        <div>
          <h2>Thread</h2>
          <p>{Math.max(0, thread.messages.length - 1)} respostas</p>
        </div>
        <button className="icon-btn" onClick={() => useApp.getState().closeThread()} aria-label="Fechar thread">
          <Icon name="x" size={15} />
        </button>
      </header>
      {thread.loading ? (
        <div className="messages center">
          <span className="spinner" />
        </div>
      ) : (
        <MessageList messages={thread.messages} inThread channel={channel} focus={thread.focus} />
      )}
      <Composer channel={channel} threadTs={thread.ts} placeholder="Responder na thread" />
    </aside>
  );
}
