// Regras da tela de atividade: abas, filtro de não lidas, grupos por dia e textos de contexto.
import type { ConversationView, InboxItem, InboxKind } from "../api/types";
import { dayLabel } from "./format";

export type InboxTab = "all" | InboxKind;

export const TABS: { id: InboxTab; label: string }[] = [
  { id: "all", label: "Todas" },
  { id: "direct", label: "MDs" },
  { id: "mention", label: "Menções" },
  { id: "thread_reply", label: "Conversas" },
  { id: "reaction", label: "Reações" },
];

export function filterInbox(items: InboxItem[], tab: InboxTab, onlyUnread: boolean): InboxItem[] {
  return items.filter((i) => (tab === "all" || i.kind === tab) && (!onlyUnread || !i.read));
}

export function unreadIn(items: InboxItem[], tab: InboxTab): number {
  return filterInbox(items, tab, true).length;
}

/** Os itens em blocos por dia, na ordem em que chegaram (mais novos primeiro). */
export function byDay(items: InboxItem[], now = new Date()): { day: string; items: InboxItem[] }[] {
  const out: { day: string; items: InboxItem[] }[] = [];
  for (const i of items) {
    const day = dayLabel(String(i.at), now);
    const last = out[out.length - 1];
    if (last?.day === day) last.items.push(i);
    else out.push({ day, items: [i] });
  }
  return out;
}

/** Onde aconteceu, como a linha de baixo do item no Slack: "Menção em #geral". */
export function context(i: InboxItem, c: ConversationView | undefined): string {
  const place = !c ? "" : c.kind === "channel" ? `#${c.name}` : c.kind === "group" ? c.name : "mensagem direta";
  switch (i.kind) {
    case "direct":
      return c?.kind === "group" ? `Mensagem em grupo · ${c.name}` : "Mensagem direta";
    case "mention":
      return place ? `Menção em ${place}` : "Menção";
    case "thread_reply":
      return place ? `Resposta na sua thread em ${place}` : "Resposta na sua thread";
    case "reaction":
      return place ? `Reação à sua mensagem em ${place}` : "Reação à sua mensagem";
  }
}
