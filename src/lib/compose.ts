// Regras puras do campo de mensagem.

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
