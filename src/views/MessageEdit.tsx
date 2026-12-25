import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../api/commands";
import type { Message } from "../api/types";
import { Modal } from "../components/Modal";
import { editable, encodeMentions } from "../lib/compose";
import { useApp } from "../state/store";

/** Troca o texto no lugar da mensagem. */
export function MessageEditor({ channel, message, onClose }: { channel: string; message: Message; onClose: () => void }) {
  const [start] = useState(() => editable(message.text, (id) => useApp.getState().users[id]?.name));
  const [text, setText] = useState(start.text);
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    box.current?.focus();
    box.current?.setSelectionRange(start.text.length, start.text.length);
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [text]);

  const save = async () => {
    if (!text.trim() || saving) return;
    if (text === start.text) return onClose();
    const names = new Map(start.picked);
    for (const u of Object.values(useApp.getState().users)) if (!u.deleted && !names.has(u.name) && text.includes(`@${u.name}`)) names.set(u.name, u.id);
    const next = encodeMentions(text.trim(), names);
    setSaving(true);
    try {
      await api.editMessage(channel, message.ts, next);
      useApp.getState().onChanged(channel, { ...message, text: next, block_text: "", edited: { ts: message.ts } });
      onClose();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
      setSaving(false);
    }
  };

  return (
    <div className="msg-edit">
      <textarea
        ref={box}
        rows={1}
        value={text}
        aria-label="Editar mensagem"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <div className="msg-edit-actions">
        <button onClick={onClose} disabled={saving}>
          Cancelar
        </button>
        <button className="primary" onClick={save} disabled={!text.trim() || saving}>
          Salvar
        </button>
      </div>
    </div>
  );
}

export function DeleteMessage({ channel, message, onClose }: { channel: string; message: Message; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteMessage(channel, message.ts);
      useApp.getState().onDeleted(channel, message.ts);
      onClose();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
      setBusy(false);
    }
  };
  const shown = editable(message.text, (id) => useApp.getState().users[id]?.name).text.trim() || message.files.map((f) => f.title || f.name).join(", ");
  return (
    <Modal
      title="Apagar esta mensagem?"
      subtitle="Ela some para todos da conversa, e não dá para desfazer."
      icon="trash"
      onClose={onClose}
      width={420}
      footer={
        <>
          <button onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button className="primary" onClick={remove} disabled={busy} autoFocus>
            Apagar
          </button>
        </>
      }
    >
      <p className="msg-delete">{shown.length > 300 ? `${shown.slice(0, 300)}…` : shown}</p>
    </Modal>
  );
}
