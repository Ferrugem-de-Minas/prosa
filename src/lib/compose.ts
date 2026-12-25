// Regras puras do campo de mensagem.
import type { Message } from "../api/types";
import { unescape } from "./mrkdwn";

/** O "@trecho" que está sendo digitado logo antes do cursor. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = text.slice(0, caret).match(/(?:^|[\s(])@([\p{L}\p{N}._-]*)$/u);
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
}

/** Troca "@Nome" pelo código do Slack, do nome mais longo para o mais curto. */
export function encodeMentions(text: string, picked: Map<string, string>): string {
  const names = [...picked.keys()].sort((a, b) => b.length - a.length);
  if (!names.length) return text;
  const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return text.replace(new RegExp(`@(${esc.join("|")})(?![\\p{L}\\p{N}])`, "gu"), (_, n: string) => `<@${picked.get(n)}>`);
}

/** O texto de uma mensagem como se escreve no campo, e quem cada "@Nome" é. Dois com o mesmo nome: o segundo fica com o código. */
export function editable(text: string, nameOf: (id: string) => string | undefined): { text: string; picked: Map<string, string> } {
  const picked = new Map<string, string>();
  const shown = text.replace(/<@(\w+)(?:\|[^>]*)?>/g, (code, id: string) => {
    const name = nameOf(id);
    if (!name || (picked.has(name) && picked.get(name) !== id)) return code;
    picked.set(name, id);
    return `@${name}`;
  });
  return { text: unescape(shown), picked };
}

/** Só o autor mexe; o Slack não diz o que faz com os arquivos de uma mensagem editada, então nessas só se apaga. */
export const canDelete = (m: Message, me?: string) => !!me && m.user === me && ["", "thread_broadcast", "file_share", "me_message"].includes(m.subtype);
export const canEdit = (m: Message, me?: string) => canDelete(m, me) && !m.files.length && !!m.text.trim();
