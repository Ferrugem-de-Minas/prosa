import { expect, it } from "vitest";
import type { ConversationView, InboxItem } from "../api/types";
import { byDay, context, filterInbox, unreadIn } from "./inbox";

const item = (id: string, extra: Partial<InboxItem> = {}): InboxItem => ({
  id,
  kind: "mention",
  channel: "C1",
  ts: "1.0",
  thread_ts: "",
  user: "U2",
  username: "",
  text: "oi",
  reaction: "",
  at: 1_700_000_000,
  read: false,
  ...extra,
});
const conv = (kind: ConversationView["kind"], name: string): ConversationView => ({ id: "C1", name, kind, is_private: false, topic: "", user: "", unread: 0, mentions: 0, last_ts: "", auto: false, huddle: null });

it("filtra por aba e por não lidas", () => {
  const list = [item("a"), item("b", { kind: "direct", read: true }), item("c", { kind: "reaction" })];
  expect(filterInbox(list, "all", false).map((i) => i.id)).toEqual(["a", "b", "c"]);
  expect(filterInbox(list, "direct", false).map((i) => i.id)).toEqual(["b"]);
  expect(filterInbox(list, "all", true).map((i) => i.id)).toEqual(["a", "c"]);
  expect(unreadIn(list, "direct")).toBe(0);
  expect(unreadIn(list, "all")).toBe(2);
});

it("agrupa por dia mantendo a ordem", () => {
  const now = new Date(2026, 11, 21, 12);
  const today = new Date(2026, 11, 21, 9).getTime() / 1000;
  const days = byDay([item("a", { at: today }), item("b", { at: today - 60 }), item("c", { at: today - 86400 })], now);
  expect(days.map((d) => [d.day, d.items.map((i) => i.id)])).toEqual([
    ["Hoje", ["a", "b"]],
    ["Ontem", ["c"]],
  ]);
});

it("diz onde aconteceu", () => {
  expect(context(item("a"), conv("channel", "geral"))).toBe("Menção em #geral");
  expect(context(item("a", { kind: "direct" }), conv("direct", "Ana"))).toBe("Mensagem direta");
  expect(context(item("a", { kind: "direct" }), conv("group", "ana, bia"))).toBe("Mensagem em grupo · ana, bia");
  expect(context(item("a", { kind: "thread_reply" }), conv("channel", "dev"))).toBe("Resposta na sua thread em #dev");
  expect(context(item("a", { kind: "reaction" }), undefined)).toBe("Reação à sua mensagem");
});
