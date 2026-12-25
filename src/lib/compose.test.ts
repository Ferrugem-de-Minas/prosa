import { expect, it } from "vitest";
import { canDelete, canEdit, editable, encodeMentions, mentionAt } from "./compose";

it("acha a menção antes do cursor, sem confundir com e-mail", () => {
  expect(mentionAt("oi @jú", 6)).toEqual({ start: 3, query: "jú" });
  expect(mentionAt("a@b", 3)).toBeNull();
  expect(mentionAt("@ana tudo", 9)).toBeNull();
});

it("troca o nome mais longo primeiro", () => {
  const p = new Map([["Ana", "U1"], ["Ana Lima", "U2"]]);
  expect(encodeMentions("@Ana Lima e @Ana, não @Anabela", p)).toBe("<@U2> e <@U1>, não @Anabela");
});

it("o texto para editar volta igual ao Slack", () => {
  const names: Record<string, string> = { U1: "Ana", U2: "Ana Lima", U3: "Ana" };
  const original = "oi <@U2> e <@U1>, veja <https://x.example|isto> em <#C1|geral> &amp; <@U3> <@U9>";
  const { text, picked } = editable(original, (id) => names[id]);
  expect(text).toBe("oi @Ana Lima e @Ana, veja <https://x.example|isto> em <#C1|geral> & <@U3> <@U9>");
  expect(encodeMentions(text, picked)).toBe(original.replace("&amp;", "&"));
});

it("só mexe no que é seu, e não edita o que tem arquivo", () => {
  const m = (extra = {}) => ({ user: "U1", subtype: "", text: "oi", files: [], ...extra }) as any;
  expect([canEdit(m(), "U1"), canEdit(m(), "U2"), canEdit(m(), undefined)]).toEqual([true, false, false]);
  expect([canEdit(m({ files: [{}] }), "U1"), canDelete(m({ files: [{}] }), "U1"), canDelete(m({ subtype: "channel_join" }), "U1")]).toEqual([false, true, false]);
});
