import { expect, it } from "vitest";
import { encodeMentions, mentionAt } from "./compose";

it("acha a menção antes do cursor, sem confundir com e-mail", () => {
  expect(mentionAt("oi @jú", 6)).toEqual({ start: 3, query: "jú" });
  expect(mentionAt("a@b", 3)).toBeNull();
  expect(mentionAt("@ana tudo", 9)).toBeNull();
});

it("troca o nome mais longo primeiro", () => {
  const p = new Map([["Ana", "U1"], ["Ana Lima", "U2"]]);
  expect(encodeMentions("@Ana Lima e @Ana, não @Anabela", p)).toBe("<@U2> e <@U1>, não @Anabela");
});
