import { expect, it } from "vitest";
import type { ConversationView, UserView } from "../api/types";
import { searchConversations, searchPeople } from "./search";

const u = (id: string, name: string, x: Partial<UserView> = {}): UserView => ({
  id, name, title: "", avatar: "", is_bot: false, deleted: false, real_name: "", handle: "", email: "", ...x,
});
const ids = (l: { id: string }[]) => l.map((x) => x.id);

it("acha por apelido, nome completo, usuário, e-mail e cargo", () => {
  const list = [
    u("1", "Juca", { real_name: "João Carlos Nóbrega", handle: "jcn", email: "joao.nobrega@ana.com", title: "Gerente de Produto" }),
    u("2", "Ana"),
  ];
  for (const q of ["juca", "nobrega joao", "@jcn", "joao.nob", "gerente produto"]) expect(ids(searchPeople(list, q)), q).toEqual(["1"]);
  expect(ids(searchPeople(list, "ana")), "o domínio do e-mail não conta").toEqual(["2"]);
  expect(searchPeople(list, "juca xyz")).toEqual([]);
});

it("com quem você fala vem antes; quem saiu não aparece", () => {
  const list = [u("1", "Ana A"), u("2", "Ana B"), u("3", "Ana C", { deleted: true })];
  expect(ids(searchPeople(list, "ana", new Map([["2", 10]])))).toEqual(["2", "1"]);
});

it("começo do nome, depois começo de palavra, depois o meio", () => {
  const list = [u("1", "Mariana"), u("2", "Ana Lima"), u("3", "Júlia Ana")];
  expect(ids(searchPeople(list, "ana"))).toEqual(["2", "3", "1"]);
  expect(ids(searchPeople(list, "jul"))).toEqual(["3"]);
});

it("conversas sem acento e em qualquer ordem", () => {
  const c = (id: string, name: string) => ({ id, name, last_ts: "" }) as ConversationView;
  const list = [c("1", "avisos-produção"), c("2", "producao"), c("3", "geral")];
  expect(ids(searchConversations(list, "producao"))).toEqual(["2", "1"]);
  expect(ids(searchConversations(list, "#prod avisos"))).toEqual(["1"]);
});
