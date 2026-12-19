import { expect, it } from "vitest";
import type { UserView } from "../api/types";
import { encodeMentions, matchUsers, mentionAt } from "./compose";

const u = (id: string, name: string, deleted = false): UserView => ({ id, name, title: "", avatar: "", is_bot: false, deleted });

it("acha a menção antes do cursor, sem confundir com e-mail", () => {
  expect(mentionAt("oi @jú", 6)).toEqual({ start: 3, query: "jú" });
  expect(mentionAt("a@b", 3)).toBeNull();
  expect(mentionAt("@ana tudo", 9)).toBeNull();
});

it("completa sem acento e sem quem já saiu", () => {
  const list = [u("1", "Mariana"), u("2", "Ana Lima"), u("3", "Júlia Ana"), u("4", "Ana Velha", true)];
  expect(matchUsers(list, "ana").map((x) => x.id)).toEqual(["2", "3", "1"]);
  expect(matchUsers(list, "jul").map((x) => x.id)).toEqual(["3"]);
});

it("troca o nome mais longo primeiro", () => {
  const p = new Map([["Ana", "U1"], ["Ana Lima", "U2"]]);
  expect(encodeMentions("@Ana Lima e @Ana, não @Anabela", p)).toBe("<@U2> e <@U1>, não @Anabela");
});
