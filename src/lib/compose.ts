// Regras puras do campo de mensagem.
import type { UserView } from "../api/types";

/** O "@trecho" que está sendo digitado logo antes do cursor. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = text.slice(0, caret).match(/(?:^|[\s(])@([\p{L}\p{N}._-]*)$/u);
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Pessoas para completar: quem começa com o trecho vem antes. */
export function matchUsers(users: UserView[], query: string, limit = 7): UserView[] {
  const q = plain(query);
  const rank = (u: UserView) => {
    const n = plain(u.name);
    return n.startsWith(q) ? 0 : n.split(/\s+/).some((p) => p.startsWith(q)) ? 1 : n.includes(q) ? 2 : 3;
  };
  return users
    .filter((u) => !u.deleted && rank(u) < 3)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** Troca "@Nome" pelo código do Slack, do nome mais longo para o mais curto. */
export function encodeMentions(text: string, picked: Map<string, string>): string {
  const names = [...picked.keys()].sort((a, b) => b.length - a.length);
  if (!names.length) return text;
  const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return text.replace(new RegExp(`@(${esc.join("|")})(?![\\p{L}\\p{N}])`, "gu"), (_, n: string) => `<@${picked.get(n)}>`);
}
