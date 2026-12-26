import { beforeEach, expect, it, vi } from "vitest";
import source from "./handle.ts?raw";
import tools from "./tools.json";

// Um Slack de mentira, com o que os comandos do Rust fariam.
const db = vi.hoisted(() => ({ calls: [] as any[], rule: {} as any, settings: {} as any, history: [] as any[], images: {} as Record<string, string>, inbox: [] as any[], conversations: [] as any[] }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, a: any) => {
    db.calls.push([cmd, a]);
    switch (cmd) {
      case "older_messages": return { messages: db.history, has_more: true };
      case "thread": return db.history;
      case "file_image": {
        if (!db.images[a.url]) throw "este arquivo não dá para mostrar aqui";
        return db.images[a.url];
      }
      case "messages_around": return { messages: db.history, has_more: false };
      case "send_message": return { ts: "9.0", user: "U1", text: a.text, thread_ts: "", files: [], reactions: [], attachments: [], reply_count: 0 };
      case "open_direct": return { id: "D9", name: "Bruno Lima", kind: "direct", user: a.user, unread: 0, mentions: 0, last_ts: "", topic: "", is_private: true, auto: false };
      case "get_rule": return { ...db.rule };
      case "set_rule": return void (db.rule = a.rule);
      case "get_settings": return structuredClone(db.settings);
      case "save_settings": return void (db.settings = { ...a.settings, launch_at_login: a.launchAtLogin, has_claude_key: false });
      case "set_paused": return void (db.settings.ai.paused = a.paused);
      case "list_sections": return [];
      case "list_inbox": return structuredClone(db.inbox);
      case "read_inbox": return void db.inbox.forEach((i) => (!a.ids.length || a.ids.includes(i.id)) && (i.read = true));
      case "list_conversations": return db.conversations;
      case "overview": return { connection: { state: "online", message: "" }, session: null, accounts: [], claude_ready: true, version: "1" };
      case "claude_status": return { logged_in: true };
    }
  },
}));

const { api } = await import("../api/commands");
const { useApp } = await import("../state/store");
const { handlers } = await import("./handle");
const { DECLINED, history, run, testCall } = await import("./bridge");
const go = (name: string, args: any = {}, call = testCall()) => run(handlers, name, args, call);
const called = (cmd: string) => db.calls.filter(([c]) => c === cmd).map(([, a]) => a);

const user = (id: string, name: string) => ({ id, name, title: "", avatar: "", is_bot: false, deleted: false, real_name: name, handle: name.split(" ")[0].toLowerCase(), email: `${id}@example.com` });
const conversation = (id: string, name: string, extra = {}) => ({ id, name, kind: "channel" as const, is_private: false, topic: "", user: "", unread: 0, mentions: 0, last_ts: "1.0", auto: false, huddle: null, ...extra });
const message = (text: string, extra = {}) => ({ ts: "1700000000.0001", user: "U2", bot_id: "", username: "", text, subtype: "", thread_ts: "", reply_count: 0, edited: null, files: [], reactions: [], attachments: [], block_text: "", ...extra });

beforeEach(() => {
  db.calls = [];
  db.rule = { enabled: false, instructions: "" };
  db.history = [];
  db.images = {};
  db.inbox = [];
  db.settings = { close_to_tray: true, start_minimized: false, notifications: true, launch_at_login: false, has_claude_key: false, ai: { engine: "subscription", model: "m", paused: false, persona: "", signature_on: true, signature: "s", delay_secs: 20, max_per_hour: 20, max_in_a_row: 4, channels_only_mentions: true } };
  history.set([]);
  useApp.setState({
    overview: { connection: { state: "online", message: "" }, session: { team_id: "T", team_name: "Acme", team_url: "", user_id: "U1", user_name: "ana" }, accounts: [], claude_ready: true, version: "1" },
    users: { U1: user("U1", "Ana Souza"), U2: user("U2", "Bruno Lima") },
    conversations: [conversation("C1", "geral"), conversation("C2", "vendas")],
    sections: [],
    presence: {},
  });
});

it("toda ferramenta descrita existe, e toda ação da api tem ferramenta", () => {
  expect(Object.keys(handlers).sort()).toEqual(tools.map((t) => t.name).sort());
  // Passam pela store, ou só servem para desenhar a tela.
  const elsewhere = ["users", "groups", "presence", "open", "emoji", "fileAudio", "sections", "setStar", "close", "readInbox"];
  expect(Object.keys(api).filter((m) => !new RegExp(`api\\.${m}\\b`).test(source) && !elsewhere.includes(m))).toEqual([]);
});

it("enviar mostra o texto exato, marca a pessoa certa e depende da confirmação", async () => {
  await expect(go("send_message", { conversation: "geral", text: "oi" }, testCall(() => null))).rejects.toThrow(DECLINED);
  expect(called("send_message")).toEqual([]);
  const call = testCall();
  await go("send_message", { conversation: "#Geral", text: "oi @Bruno Lima, tudo bem?" }, call);
  expect(call.asked[0]).toContain("oi @Bruno Lima, tudo bem?");
  expect(call.asked[0]).toContain("Menciona: Bruno Lima");
  expect(called("send_message")[0]).toMatchObject({ id: "C1", text: "oi <@U2>, tudo bem?" });
});

it("enviar arquivos mostra cada caminho, marca a pessoa e depende da confirmação", async () => {
  await expect(go("send_files", { conversation: "geral", paths: ["/home/ana/foto.png"] }, testCall(() => null))).rejects.toThrow(DECLINED);
  expect(called("send_files")).toEqual([]);
  await expect(go("send_files", { conversation: "geral", paths: ["foto.png"] })).rejects.toThrow("absolute");
  await expect(go("send_files", { conversation: "geral", paths: [] })).rejects.toThrow("at least 1");
  const call = testCall();
  await go("send_files", { conversation: "geral", paths: ["/home/ana/foto.png", "/home/ana/nota.pdf"], text: "veja @Bruno Lima", thread: "1700000000.0001" }, call);
  expect(call.asked[0]).toContain("2 arquivos");
  expect(call.asked[0]).toContain("/home/ana/nota.pdf");
  expect(called("send_files")[0]).toEqual({ id: "C1", text: "veja <@U2>", files: [{ path: "/home/ana/foto.png" }, { path: "/home/ana/nota.pdf" }], threadTs: "1700000000.0001" });
});

it("mostra quem está online nas pessoas e nas diretas", async () => {
  useApp.setState({ presence: { U2: true, U1: false }, conversations: [conversation("D2", "Bruno Lima", { kind: "direct", user: "U2" })] });
  expect(await go("list_people", { search: "bruno" })).toContain("U2 Bruno Lima (@bruno, online)");
  expect(await go("list_people", { search: "ana" })).toContain("(@ana, away)");
  expect(await go("list_conversations", {})).toContain("D2 Bruno Lima (direct, online)");
});

it("avisa quando a mensagem chama todo mundo", async () => {
  const call = testCall();
  await go("send_message", { conversation: "geral", text: "@here reunião" }, call);
  expect(call.asked[0]).toContain("Avisa todo mundo");
});

it("ler não marca como lida, mostra nomes e esconde segredos", async () => {
  db.history = [message("oi <@U1>, veja <https://x.example.com|o link> &amp; a senha: hunter22")];
  const out = await go("read_messages", { conversation: "geral" });
  expect(out).toContain("Bruno Lima: oi @Ana Souza, veja o link (https://x.example.com) & a senha: ‹hidden›");
  expect(called("mark_read").length + called("open_conversation").length).toBe(0);
});

it("ver a mensagem traz o texto e as imagens, e avisa das que não vieram", async () => {
  const file = (name: string, extra = {}) => ({ id: name, name, title: "", mimetype: "image/png", permalink: `https://x/${name}`, url_private: `full/${name}`, thumb_360: `360/${name}`, thumb_1024: "", size: 1000, subtype: "", ...extra });
  db.history = [
    message("a thread", { ts: "1.0", files: [file("outra.png")] }),
    message("olha <@U1>", { ts: "2.0", files: [file("quebrada.png"), file("tela.png"), file("nota.pdf", { mimetype: "application/pdf" }), file("grande.png", { size: 9e6, thumb_1024: "1024/grande.png" }), file("foto.heic", { mimetype: "image/heic" })] }),
  ];
  db.images = { "full/tela.png": "data:image/png;base64,VEVMQQ==", "1024/grande.png": "data:image/jpeg;charset=x;base64,R1JBTkRF", "360/foto.heic": "data:image/jpeg;base64,Rk9UTw==" };
  const call = testCall();
  const out = await go("view_message", { conversation: "geral", message: "2.0" }, call);
  expect(out).toContain("Bruno Lima: olha @Ana Souza");
  expect(out).not.toContain("a thread");
  expect(out).toContain("[file: nota.pdf");
  expect(out).toContain("[image not shown: quebrada.png: este arquivo");
  expect(out).toContain("[image 1: tela.png]\n[image 2: grande.png (reduced)]\n[image 3: foto.heic (reduced)]");
  expect(call.images).toEqual([
    { data: "VEVMQQ==", mimeType: "image/png" },
    { data: "R1JBTkRF", mimeType: "image/jpeg" },
    { data: "Rk9UTw==", mimeType: "image/jpeg" },
  ]);
  expect(called("mark_read").length + called("open_conversation").length).toBe(0);
  await expect(go("view_message", { conversation: "geral", message: "3.0" })).rejects.toThrow("no message 3.0");
});

it("só abre conversa nova com alguém na hora de enviar", async () => {
  await expect(go("read_messages", { conversation: "Bruno Lima" })).rejects.toThrow("no conversation with Bruno");
  expect(called("open_direct")).toEqual([]);
  await go("send_message", { conversation: "bruno", text: "oi" });
  expect(called("send_message")[0].id).toBe("D9");
  await expect(go("read_messages", { conversation: "gerla" })).rejects.toThrow("not found");
});

it("ligar a IA pede confirmação; desligar não; e tudo volta", async () => {
  await expect(go("set_auto_reply", { conversation: "geral", on: true }, testCall(() => null))).rejects.toThrow(DECLINED);
  await go("set_auto_reply", { conversation: "geral", on: true, instructions: "seja breve" });
  expect(db.rule).toEqual({ enabled: true, instructions: "seja breve" });
  await go("undo");
  expect(db.rule.enabled).toBe(false);
  const call = testCall();
  await go("pause_auto_replies", { paused: true }, call);
  expect(call.asked).toEqual([]);
  expect(db.settings.ai.paused).toBe(true);
  await expect(go("undo")).rejects.toThrow("nothing done");
});

it("preferências mudam só o pedido, e tirar a marca da IA pergunta antes", async () => {
  await go("edit_settings", { delay_seconds: 60, notifications: false });
  expect(db.settings).toMatchObject({ notifications: false, close_to_tray: true, ai: { delay_secs: 60, max_per_hour: 20 } });
  await expect(go("edit_settings", { signature_on: false }, testCall(() => null))).rejects.toThrow(DECLINED);
  await go("undo");
  expect(db.settings).toMatchObject({ notifications: true, ai: { delay_secs: 20 } });
});

it("a atividade mostra o que é de cada um e marca como lida só o pedido", async () => {
  const entry = (id: string, kind: string, extra = {}) => ({ id, kind, channel: "C1", ts: "1700000000.0001", thread_ts: "", user: "U2", username: "", text: "oi <@U1>", reaction: "", at: 1700000000, read: false, ...extra });
  db.inbox = [entry("mention:C1:1", "mention"), entry("reaction:C1:1:U2:eyes", "reaction", { reaction: "eyes", read: true })];
  const out = await go("view_activity", {});
  expect(out).toContain("mention:C1:1 UNREAD");
  expect(out).toContain("mention in #geral (C1) by Bruno Lima: oi @Ana Souza");
  expect(out).toContain(":eyes:");
  expect(await go("view_activity", { unread: true })).not.toContain("reaction:");
  await expect(go("mark_activity_read", {})).rejects.toThrow('"items" or "all"');
  await expect(go("mark_activity_read", { items: ["nada"] })).rejects.toThrow("not in the activity");
  await go("mark_activity_read", { items: ["mention:C1:1"] });
  expect(called("read_inbox")).toEqual([{ ids: ["mention:C1:1"] }]);
  expect(await go("view_activity", { unread: true })).toBe("Nothing unread in the activity.");
});

it("entrar na huddle mostra quem está, pede confirmação e só existe com huddle em andamento", async () => {
  db.conversations = [conversation("C1", "geral", { huddle: { participants: ["U2"], started: 1, link: "https://app.slack.com/huddle/T/C1" } }), conversation("C2", "vendas")];
  useApp.setState({ conversations: db.conversations });
  expect(await go("list_conversations")).toContain("huddle in progress with Bruno Lima");
  await expect(go("join_huddle", { conversation: "vendas" })).rejects.toThrow("no huddle");
  await expect(go("join_huddle", { conversation: "geral" }, testCall(() => null))).rejects.toThrow(DECLINED);
  expect(called("join_huddle")).toEqual([]);
  const call = testCall();
  await go("join_huddle", { conversation: "geral" }, call);
  expect(call.asked[0]).toContain("Quem está: Bruno Lima");
  expect(called("join_huddle")).toEqual([{ id: "C1" }]);
});

it("quem está chamando aparece no status, e ignorar só esconde o aviso", async () => {
  useApp.setState({ ringing: { channel: "D7", room: "R1", from: "U2", conversation: "" } });
  expect(await go("view_status")).toContain("Bruno Lima is calling you");
  await go("ignore_call");
  expect(useApp.getState().ringing).toBeNull();
  expect(await go("ignore_call")).toBe("no one is calling");
  await go("edit_settings", { ring: false, raise_on_call: true });
  expect(db.settings).toMatchObject({ ring: false, raise_on_call: true, notifications: true });
});

it("editar mostra antes e depois, só vale para as suas, e dá para desfazer", async () => {
  db.history = [message("oi <@U2>", { user: "U1", ts: "1.0" }), message("dele", { ts: "2.0" }), message("com foto", { user: "U1", ts: "3.0", files: [{ id: "F1", name: "a.png", title: "a.png" }] })];
  const args = { conversation: "geral", message: "1.0", text: "olá @Bruno Lima" };
  await expect(go("edit_message", args, testCall(() => null))).rejects.toThrow(DECLINED);
  expect(called("edit_message")).toEqual([]);
  await expect(go("edit_message", { ...args, message: "2.0" })).rejects.toThrow("own messages");
  await expect(go("edit_message", { ...args, message: "3.0" })).rejects.toThrow("files");
  await expect(go("edit_message", { ...args, message: "8.0" })).rejects.toThrow("not found");
  const call = testCall();
  await go("edit_message", args, call);
  expect(call.asked[0]).toContain("Antes: oi @Bruno Lima");
  expect(call.asked[0]).toContain("Depois: olá @Bruno Lima");
  await go("undo");
  expect(called("edit_message").map((x) => x.text)).toEqual(["olá <@U2>", "oi <@U2>"]);
});

it("apagar mostra a mensagem, pede confirmação e tira da tela", async () => {
  db.history = [message("engano", { user: "U1", ts: "1.0" }), message("dele", { ts: "2.0" })];
  useApp.setState({ selectedId: "C1", messages: [...db.history] });
  await expect(go("delete_message", { conversation: "geral", message: "1.0" }, testCall(() => null))).rejects.toThrow(DECLINED);
  await expect(go("delete_message", { conversation: "geral", message: "2.0" })).rejects.toThrow("own messages");
  expect(called("delete_message")).toEqual([]);
  const call = testCall();
  await go("delete_message", { conversation: "geral", message: "1.0" }, call);
  expect(call.asked[0]).toContain("engano");
  expect(called("delete_message")).toEqual([{ id: "C1", ts: "1.0" }]);
  expect(useApp.getState().messages.map((m) => m.ts)).toEqual(["2.0"]);
});

it("quem a pessoa autorizou envia sem confirmar, só onde ela deixou", async () => {
  await expect(go("authorize_sender", { name: "Piloto", conversations: ["geral"] }, testCall(() => null))).rejects.toThrow(DECLINED);
  const ask = testCall();
  const grant = (await go("authorize_sender", { name: "Piloto", conversations: ["geral"] }, ask)).replace("grant ", "");
  expect(ask.asked[0]).toContain("geral");
  const no = () => testCall(() => null);
  await go("send_message", { conversation: "geral", text: "oi", grant }, no());
  expect(called("send_message")).toHaveLength(1);
  // Outra conversa, aviso geral e código errado continuam passando pela pessoa.
  await expect(go("send_message", { conversation: "vendas", text: "oi", grant }, no())).rejects.toThrow(DECLINED);
  await expect(go("send_message", { conversation: "geral", text: "@here oi", grant }, no())).rejects.toThrow(DECLINED);
  await expect(go("send_message", { conversation: "geral", text: "oi", grant: "x" }, no())).rejects.toThrow(DECLINED);
  for (let i = 1; i < 30; i++) await go("send_message", { conversation: "geral", text: "oi", grant }, no());
  await expect(go("send_message", { conversation: "geral", text: "a 31ª", grant }, no())).rejects.toThrow(DECLINED);
  expect(called("send_message")).toHaveLength(30);
  await go("revoke_senders");
  await expect(go("send_message", { conversation: "geral", text: "oi", grant }, no())).rejects.toThrow(DECLINED);
});
