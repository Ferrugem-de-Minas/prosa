// Busca local de pessoas e conversas: sem acento, por qualquer parte do nome, em qualquer ordem.
import type { ConversationView, UserView } from "../api/types";

export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const words = (q: string) => plain(q).split(/[\s@#,]+/).filter(Boolean);

/** 0 = o nome começa assim; 1 = uma palavra começa; 2 = aparece no meio; null = não tem. */
function match(text: string, word: string): number | null {
  const t = plain(text);
  if (t.startsWith(word)) return 0;
  if (t.split(/[\s._-]+/).some((p) => p.startsWith(word))) return 1;
  return t.includes(word) ? 2 : null;
}

function scoreUser(u: UserView, parts: string[]): number | null {
  let total = 0;
  for (const w of parts) {
    const best = [
      match(u.name, w),
      add(match(u.real_name, w), 0.5),
      add(match(u.handle, w), 0.5),
      add(match(u.email.split("@")[0], w), 1),
      add(match(u.title, w), 3),
    ].filter((x): x is number => x !== null);
    if (!best.length) return null;
    total += Math.min(...best);
  }
  return total;
}

const add = (n: number | null, extra: number) => (n === null ? null : n + extra);

/** Todas as palavras precisam bater em nome, usuário, e-mail ou cargo. Com quem você fala vem antes. */
export function searchPeople(users: UserView[], query: string, recent: Map<string, number> = new Map(), limit = 8): UserView[] {
  const parts = words(query);
  return users
    .map((u) => ({ u, s: u.deleted ? null : scoreUser(u, parts) }))
    .filter((x): x is { u: UserView; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || (recent.get(b.u.id) ?? 0) - (recent.get(a.u.id) ?? 0) || a.u.name.localeCompare(b.u.name))
    .slice(0, limit)
    .map((x) => x.u);
}

export function searchConversations(list: ConversationView[], query: string, limit = 8): ConversationView[] {
  const parts = words(query);
  return list
    .map((c) => ({ c, s: parts.map((w) => match(c.name, w)) }))
    .filter((x) => x.s.every((n) => n !== null))
    .sort((a, b) => sum(a.s) - sum(b.s) || parseFloat(b.c.last_ts || "0") - parseFloat(a.c.last_ts || "0") || a.c.name.localeCompare(b.c.name))
    .slice(0, limit)
    .map((x) => x.c);
}

const sum = (n: (number | null)[]) => n.reduce<number>((a, b) => a + (b ?? 0), 0);
