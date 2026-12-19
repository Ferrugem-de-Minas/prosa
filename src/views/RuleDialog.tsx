import { useEffect, useState } from "react";
import { api, errorText } from "../api/commands";
import type { AutoRule } from "../api/types";
import { Modal } from "../components/Modal";
import { Toggle } from "../components/Toggle";
import { useApp } from "../state/store";

export function RuleDialog() {
  const id = useApp((s) => s.ruleEditing);
  const c = useApp((s) => s.conversations.find((x) => x.id === s.ruleEditing));
  const [rule, setRule] = useState<AutoRule | null>(null);

  useEffect(() => {
    setRule(null);
    if (id) api.getRule(id).then(setRule).catch((e) => useApp.getState().notify(errorText(e), "error"));
  }, [id]);

  if (!id || !c || !rule) return null;
  const close = () => useApp.setState({ ruleEditing: null });
  const save = async () => {
    try {
      await api.setRule(id, rule);
      useApp.getState().upsertConversation({ ...c, auto: rule.enabled });
      useApp.getState().notify("Instruções salvas.");
      close();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
    }
  };

  return (
    <Modal
      title={`Respostas automáticas · ${c.name}`}
      subtitle="Vale só para esta conversa, junto com o que você escreveu em Preferências > IA."
      icon="bot"
      onClose={close}
      width={560}
      footer={
        <>
          <span className="spacer" />
          <button onClick={close}>Cancelar</button>
          <button className="primary" onClick={save}>
            Salvar
          </button>
        </>
      }
    >
      <div className="toggles">
        <Toggle checked={rule.enabled} onChange={(enabled) => setRule({ ...rule, enabled })} label="Ligadas nesta conversa" hint="O mesmo botão do topo da conversa." />
      </div>
      <label className="field" style={{ marginTop: 16 }}>
        <span>Instruções para esta conversa</span>
        <textarea
          rows={6}
          value={rule.instructions}
          maxLength={2000}
          onChange={(e) => setRule({ ...rule, instructions: e.target.value })}
          placeholder={"Ex.: É meu gestor. Seja formal e diga que vejo assim que sair da reunião.\nEx.: Se perguntarem do relatório, diga que sai na sexta."}
        />
      </label>
    </Modal>
  );
}
