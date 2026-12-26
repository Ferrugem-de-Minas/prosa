/** O que cada ferramenta do MCP faz. Usa a mesma api e a mesma store das telas. */
import * as senders from "./senders";
import { api } from "../api/commands";
import type { ConversationView, Message, SettingsView, SlackFile, UserView } from "../api/types";
import { canDelete, canEdit, encodeMentions } from "../lib/compose";
import { emoji, emojiImage, searchEmoji } from "../lib/emoji";
import { unescape } from "../lib/mrkdwn";
import { plain, searchConversations, searchPeople } from "../lib/search";
import { useApp } from "../state/store";
import { find, hideText, message, restore, show, undoLast, type Args, type Call, type Handler } from "./bridge";

const st = () => useApp.getState();
const people = () => Object.values(st().users);

function online() {
  const c = st().overview?.connection;
  if (!c || c.state === "signed_out") throw new Error("Prosa is not signed in to Slack; use sign_in");
}

/** Conversa pelo id, pelo nome ou pela pessoa. Com alguém novo, só abre a direta se `create`. */
async function conversationOf(wanted: string, create = false): Promise<ConversationView> {
  online();
  const list = st().conversations;
  const name = plain(wanted.trim().replace(/^[#@]/, ""));
  const exact = list.find((c) => c.id === wanted) ?? only(list.filter((c) => plain(c.name) === name), wanted);
  if (exact) return exact;
  const person = only(people().filter((u) => !u.deleted && [u.id, u.handle, u.name, u.real_name, u.email].some((x) => x && plain(x) === plain(wanted.trim().replace(/^@/, "")))), wanted);
  if (person) {
    const known = list.find((c) => c.kind === "direct" && c.user === person.id);
    if (known) return known;
    if (!create) throw new Error(`there is no conversation with ${person.name} yet`);
    const c = await api.openDirect(person.id);
    st().upsertConversation(c);
    return c;
  }
  const close = [...searchConversations(list, wanted, 6).map((c) => `${c.id} "${c.name}"`), ...searchPeople(people(), wanted, undefined, 4).map((u) => `"${u.name}" (@${u.handle})`)];
  throw new Error(`conversation not found: "${wanted}". ${close.length ? `Did you mean: ${[...new Set(close)].join("; ")}` : "Use list_conversations or list_people."}`);
}

function only<T extends { id: string; name: string }>(list: T[], wanted: string): T | undefined {
  if (list.length > 1) throw new Error(`more than one is called "${wanted}"; use the id: ${list.map((x) => `${x.id} "${x.name}"`).join(", ")}`);
  return list[0];
}

const userName = (id: string) => st().users[id]?.name ?? id;

/** ", online" ou ", away" quando o Slack já contou a presença da pessoa. */
const presenceOf = (id: string) => {
  const p = st().presence[id];
  return p === undefined ? "" : p ? ", online" : ", away";
};

/** Códigos do Slack viram nomes. */
const readable = (text: string) =>
  hideText(
    unescape(
      text
        .replace(/<@([UWB]\w+)(?:\|[^>]*)?>/g, (_, id) => `@${userName(id)}`)
        .replace(/<!subteam\^(\w+)(?:\|([^>]*))?>/g, (_, id, label) => `@${st().groups[id]?.handle ?? label ?? id}`)
        .replace(/<#(\w+)(?:\|([^>]*))?>/g, (_, id, label) => `#${label || (st().conversations.find((c) => c.id === id)?.name ?? id)}`)
        .replace(/<!(\w+)[^>]*>/g, "@$1")
        .replace(/<([^>|]+)\|([^>]+)>/g, "$2 ($1)")
        .replace(/<([a-z]+:[^>]+)>/g, "$1"),
    ),
  );

const when = (ts: string) => {
  const d = new Date(parseFloat(ts) * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

function messageText(m: Message): string {
  const extra = [
    ...m.attachments.map((a) => [a.pretext, a.title, a.text].filter(Boolean).map(readable).join(" — ")),
    ...m.files.map((f) => `[file: ${f.title || f.name} ${f.mimetype} ${f.permalink}]`),
    m.reactions.length ? `[reactions: ${m.reactions.map((r) => `:${r.name}: ${r.count}`).join(" ")}]` : "",
    m.reply_count ? `[${m.reply_count} replies in the thread]` : "",
    m.room ? `[huddle ${!m.room.has_ended && m.room.date_end <= 0 && m.room.participants.length ? `in progress with ${m.room.participants.map(userName).join(", ")}` : "ended"}]` : "",
  ].filter(Boolean);
  return `${m.ts} ${when(m.ts)} ${m.user ? userName(m.user) : m.username || "app"}: ${readable(m.text || m.block_text)}${m.edited ? " (edited)" : ""}${extra.map((x) => `\n  ${x}`).join("")}`;
}

/** Os formatos que o Claude abre; dos outros vai a miniatura, que o Slack faz em PNG ou JPEG. */
const VIEWABLE = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** Bytes de originais numa resposta, divididos entre as imagens. O que passa da sua parte vai reduzido. */
const ORIGINALS = 3_500_000;

/** O endereço da imagem que vai para o Claude: o original se couber, senão a maior miniatura. */
function imageUrl(f: SlackFile, room: number): string {
  const original = VIEWABLE.includes(f.mimetype) && f.size > 0 && f.size <= room ? f.url_private : "";
  return original || f.thumb_1024 || f.thumb_360;
}

/** Troca "@Nome" pelo código de quem existe; avisa dos que não achou só pela tela de confirmação. */
function encode(text: string): string {
  const names = new Map<string, string>();
  for (const u of people()) if (!u.deleted && text.includes(`@${u.name}`)) names.set(u.name, u.id);
  return encodeMentions(text, names);
}

/** A huddle em andamento, em uma linha. */
const huddleText = (c: ConversationView) => (c.huddle ? `huddle in progress with ${c.huddle.participants.map(userName).join(", ") || "no one"}` : "");

/** Quem está chamando você agora, se alguém está. */
function ringingText() {
  const r = st().ringing;
  if (!r) return undefined;
  return `${userName(r.from)} is calling you${r.conversation ? ` in "${r.conversation}"` : ""} (conversation ${r.channel}); join_huddle joins, ignore_call hides the alert`;
}

/** Uma mensagem sua, como está agora no Slack. */
async function mine(channel: string, ts: string, thread?: string): Promise<Message> {
  const list = thread ? await api.thread(channel, thread) : (await api.around(channel, ts)).messages;
  const m = list.find((x) => x.ts === ts);
  if (!m) throw new Error(`message ${ts} not found${thread ? "" : '; for a reply, give its "thread"'}`);
  if (!canDelete(m, st().overview?.session?.user_id)) throw new Error("only the user's own messages can be changed");
  return m;
}

const THREAD = (thread?: string) => (thread ? [`Na conversa da mensagem das ${when(thread).slice(11)}`] : []);

async function changeSettings(label: string, call: Call, patch: (s: SettingsView) => SettingsView) {
  const write = async ({ launch_at_login, has_claude_key: _, ...s }: SettingsView) => {
    await api.saveSettings(s, launch_at_login);
    await st().refreshSettings();
  };
  const before = await api.settings();
  await write(patch(before));
  call.done(label, restore(api.settings, await api.settings(), () => write(before)));
}

async function settingsText() {
  const { ai, ...s } = await api.settings();
  const { delay_secs, paused, ...rest } = ai;
  // "has_claude_key" diz só se existe: o nome cairia no filtro de segredos.
  const { has_claude_key, ...app } = s;
  return show({ ...app, ...rest, delay_seconds: delay_secs, auto_replies_paused: paused, claude_api_saved: has_claude_key });
}

export const handlers: Record<string, Handler> = {
  list_conversations: async (a) => {
    online();
    let list = a.search ? searchConversations(st().conversations, a.search, 1000) : [...st().conversations].sort((x, y) => parseFloat(y.last_ts || "0") - parseFloat(x.last_ts || "0"));
    if (a.unread) list = list.filter((c) => c.unread > 0);
    if (a.kind) list = list.filter((c) => c.kind === a.kind);
    const limit = a.limit ?? 100;
    const line = (c: ConversationView) =>
      `${c.id} ${c.kind === "channel" ? "#" : ""}${c.name} (${c.is_private && c.kind === "channel" ? "private " : ""}${c.kind}${c.kind === "direct" ? presenceOf(c.user) : ""})${c.unread ? ` ${c.unread} unread` : ""}${c.mentions ? `, ${c.mentions} mention(s)` : ""}${c.auto ? ", automatic replies on" : ""}${c.huddle ? `, ${huddleText(c)}` : ""}${c.topic ? ` — ${readable(c.topic)}` : ""}`;
    return `${list.slice(0, limit).map(line).join("\n") || "No conversations found."}${list.length > limit ? `\n… ${list.length - limit} more` : ""}`;
  },

  list_people: async (a) => {
    online();
    const line = (u: UserView) => `${u.id} ${u.name} (@${u.handle}${presenceOf(u.id)})${u.title ? ` — ${u.title}` : ""}${u.email ? ` ${u.email}` : ""}${u.is_bot ? " [bot]" : ""}`;
    return searchPeople(people(), a.search, undefined, a.limit ?? 20).map(line).join("\n") || "No one found.";
  },

  read_messages: async (a) => {
    const c = await conversationOf(a.conversation);
    if (a.before && a.around) throw new Error('use "before" or "around", not both');
    // Pedir "antes do futuro" traz as últimas sem marcar a conversa como lida.
    const page = a.around ? await api.around(c.id, a.around) : await api.older(c.id, a.before ?? "9999999999.000000");
    return `${c.name} (${c.id})${c.huddle ? `\n[${huddleText(c)}; join_huddle opens it]` : ""}\n${page.messages.map(messageText).join("\n") || "There are no messages."}${page.has_more && page.messages[0] ? `\n\nThere are older messages: before "${page.messages[0].ts}"` : ""}`;
  },

  read_thread: async (a) => {
    const c = await conversationOf(a.conversation);
    return (await api.thread(c.id, a.message)).map(messageText).join("\n") || "There are no messages.";
  },

  view_message: async (a, call) => {
    const c = await conversationOf(a.conversation);
    // Vale também para uma resposta de thread: o Slack devolve a mensagem desse ts.
    const m = (await api.thread(c.id, a.message)).find((x) => x.ts === a.message);
    if (!m) throw new Error(`there is no message ${a.message} in "${c.name}"`);
    const files = m.files.filter((f) => f.mimetype.startsWith("image/"));
    const loaded = await Promise.all(
      files.map(async (f) => {
        const name = f.title || f.name;
        const url = imageUrl(f, ORIGINALS / files.length);
        if (!url) return { note: `[image not shown: ${name}: Slack has no preview of it]` };
        try {
          const data = await api.fileImage(url);
          const comma = data.indexOf(",");
          const image = { data: data.slice(comma + 1), mimeType: data.slice("data:".length, comma).split(";")[0] };
          return { image, note: `${name}${url === f.url_private ? "" : " (reduced)"}` };
        } catch (e) {
          return { note: `[image not shown: ${name}: ${hideText(message(e))}]` };
        }
      }),
    );
    // Na ordem da mensagem, para cada nome bater com a sua imagem.
    let n = 0;
    const notes = loaded.map(({ image, note }) => {
      if (!image) return note;
      call.image(image);
      return `[image ${++n}: ${note}]`;
    });
    return [`${c.name} (${c.id})`, messageText(m), ...notes].join("\n");
  },

  search_messages: async (a) => {
    online();
    const scope = a.conversation ? (await conversationOf(a.conversation)).id : null;
    const r = await api.search(a.query, scope, a.page ?? 1);
    const lines = r.hits.map((h) => `${h.channel} ${h.channel_name} ${h.ts} ${when(h.ts)} ${h.user ? userName(h.user) : h.username}: ${readable(h.text)}${h.thread_ts && h.thread_ts !== h.ts ? ` [in the thread ${h.thread_ts}]` : ""}`);
    return `${lines.join("\n") || "No messages found."}${r.pages > 1 ? `\n\nPage ${r.page} of ${r.pages}` : ""}`;
  },

  mark_read: async (a, call) => {
    const c = await conversationOf(a.conversation);
    const last = (await api.older(c.id, "9999999999.000000")).messages.at(-1);
    if (!last) return "there are no messages";
    await api.markRead(c.id, last.ts);
    useApp.setState((s) => ({ conversations: s.conversations.map((x) => (x.id === c.id ? { ...x, unread: 0, mentions: 0 } : x)) }));
    call.done(`"${c.name}" marcada como lida`);
    return `marked "${c.name}" as read`;
  },

  view_activity: async (a) => {
    online();
    const all = await api.inbox();
    const list = all.filter((i) => (!a.kind || i.kind === a.kind) && (!a.unread || !i.read)).slice(0, a.limit ?? 50);
    const place = (id: string) => {
      const c = st().conversations.find((x) => x.id === id);
      return c ? `${c.kind === "channel" ? "#" : ""}${c.name}` : id;
    };
    const line = (i: (typeof all)[number]) =>
      `${i.id} ${i.read ? "read" : "UNREAD"} ${when(String(i.at))} ${i.kind} in ${place(i.channel)} (${i.channel}) by ${i.user ? userName(i.user) : i.username || "app"}${i.reaction ? ` :${i.reaction}:` : ""}: ${readable(i.text)}${i.thread_ts ? ` [in the thread ${i.thread_ts}]` : ""} [message ${i.ts}]`;
    return list.map(line).join("\n") || (a.unread ? "Nothing unread in the activity." : "The activity is empty.");
  },

  mark_activity_read: async (a, call) => {
    online();
    const ids: string[] = a.items ?? [];
    if (!a.all && !ids.length) throw new Error('give "items" or "all"');
    const known = new Set((await api.inbox()).map((i) => i.id));
    const missing = ids.filter((id) => !known.has(id));
    if (!a.all && missing.length) throw new Error(`not in the activity: ${missing.join(", ")}. Use view_activity`);
    await st().readInbox(a.all ? [] : ids);
    call.done(a.all ? "Atividade toda marcada como lida" : `${ids.length} ${ids.length === 1 ? "item marcado" : "itens marcados"} como lido${ids.length === 1 ? "" : "s"}`);
    return a.all ? "marked all the activity as read" : `marked ${ids.length} item(s) as read`;
  },

  send_message: async (a, call) => {
    const c = await conversationOf(a.conversation, true);
    const text = encode(a.text.trim());
    if (!text) throw new Error("the message is empty");
    // A pessoa confirma o que vai de verdade: quem será marcado aparece pelo nome.
    const mentioned = [...new Set([...text.matchAll(/<@(\w+)>/g)].map((m) => userName(m[1])))];
    const wide = /<!(here|channel|everyone)|(^|\s)@(here|channel|everyone)\b/.test(text);
    // Avisar todo mundo da conversa sempre passa pela pessoa.
    const by = a.grant && !wide ? await senders.use(a.grant, c.id) : null;
    if (!by)
      await call.confirm(
        `Enviar para "${c.name}"?`,
        [a.text.trim(), ...THREAD(a.thread), ...(mentioned.length ? [`Menciona: ${mentioned.join(", ")}`] : []), ...(wide ? ["Avisa todo mundo da conversa."] : [])],
        "Enviar",
      );
    const sent = await api.send(c.id, text, a.thread);
    if (sent.ts) st().onMessage(c.id, sent);
    call.done(`Enviada ${by ? `por ${by} ` : ""}para "${c.name}": ${a.text.trim().slice(0, 120)}`);
    return `sent to "${c.name}", ts ${sent.ts}`;
  },

  authorize_sender: async (a, call) => {
    const name = a.name.trim();
    if (!name || !a.conversations.length) throw new Error("give a name and at least one conversation");
    const list: { id: string; name: string }[] = [];
    for (const id of a.conversations as string[]) {
      const c = await conversationOf(id);
      if (!list.some((x) => x.id === c.id)) list.push({ id: c.id, name: c.name });
    }
    await call.confirm(
      `Deixar "${name}" enviar sem confirmar?`,
      [...list.map((c) => c.name), `Até ${senders.MAX_PER_HOUR} mensagens por hora, em seu nome. Avisos para todo mundo continuam pedindo confirmação.`, "Para retirar: botão Claude, em Autorizados."],
      "Autorizar",
    );
    const code = await senders.authorize(name, list);
    call.done(`"${name}" autorizado a enviar em ${list.length} ${list.length === 1 ? "conversa" : "conversas"}`);
    return `grant ${code}`;
  },

  revoke_senders: async (a, call) => {
    const n = senders.revoke(a.name);
    if (n) call.done(`${n} ${n === 1 ? "autorização retirada" : "autorizações retiradas"}`);
    return `revoked ${n}`;
  },

  edit_message: async (a, call) => {
    const c = await conversationOf(a.conversation);
    const m = await mine(c.id, a.message, a.thread);
    if (!canEdit(m, st().overview?.session?.user_id)) throw new Error("this message can't be edited: it has files or no text");
    const text = encode(a.text.trim());
    if (!text) throw new Error("the message is empty; use delete_message to delete it");
    const mentioned = [...new Set([...text.matchAll(/<@(\w+)>/g)].map((x) => userName(x[1])))];
    await call.confirm(
      `Editar a mensagem em "${c.name}"?`,
      [`Antes: ${readable(m.text)}`, `Depois: ${a.text.trim()}`, ...(mentioned.length ? [`Menciona: ${mentioned.join(", ")}`] : [])],
      "Editar",
    );
    const put = async (value: string) => {
      await api.editMessage(c.id, m.ts, value);
      st().onChanged(c.id, { ...m, text: value, block_text: "", edited: { ts: m.ts } });
      return true;
    };
    await put(text);
    call.done(`Mensagem editada em "${c.name}": ${a.text.trim().slice(0, 120)}`, () => put(unescape(m.text)));
    return "edited";
  },

  delete_message: async (a, call) => {
    const c = await conversationOf(a.conversation);
    const m = await mine(c.id, a.message, a.thread);
    const what = readable(m.text) || m.files.map((f) => f.title || f.name).join(", ");
    await call.confirm(`Apagar a mensagem em "${c.name}"?`, [what, "Ela some para todos da conversa, e não dá para desfazer."], "Apagar");
    await api.deleteMessage(c.id, m.ts);
    st().onDeleted(c.id, m.ts);
    call.done(`Mensagem apagada em "${c.name}": ${what.slice(0, 120)}`);
    return "deleted";
  },

  send_files: async (a, call) => {
    const c = await conversationOf(a.conversation, true);
    const paths: string[] = (a.paths ?? []).map((p: string) => p.trim()).filter(Boolean);
    if (!paths.length) throw new Error("give at least one file path");
    if (paths.length > 10) throw new Error("Slack takes up to 10 files per message");
    if (paths.some((p) => !/^(\/|[A-Za-z]:[\\/])/.test(p))) throw new Error("use absolute paths");
    const raw = (a.text ?? "").trim();
    const text = raw ? encode(raw) : "";
    const names = paths.map((p) => p.split(/[\\/]/).pop() || p);
    await call.confirm(
      `Enviar ${paths.length === 1 ? `"${names[0]}"` : `${paths.length} arquivos`} para "${c.name}"?`,
      [...paths.map((p) => `Arquivo: ${p}`), ...(raw ? [raw] : []), ...THREAD(a.thread)],
      "Enviar",
    );
    await api.sendFiles(c.id, text, paths.map((path) => ({ path })), a.thread);
    call.done(`${paths.length === 1 ? `"${names[0]}" enviado` : `${paths.length} arquivos enviados`} para "${c.name}"`);
    return `sent ${names.join(", ")} to "${c.name}"`;
  },

  react: async (a, call) => {
    const c = await conversationOf(a.conversation);
    const name = a.emoji.replace(/^:|:$/g, "");
    if (!emoji(name) && !emojiImage(name)) throw new Error(`there is no emoji "${name}". Similar: ${searchEmoji(name).slice(0, 10).join(", ") || "none"}`);
    const shown = emoji(name) ?? `:${name}:`;
    await call.confirm(a.remove ? `Tirar a reação ${shown} em "${c.name}"?` : `Reagir com ${shown} em "${c.name}"?`, [`Mensagem de ${when(a.message)}`], a.remove ? "Tirar" : "Reagir");
    await api.react(c.id, a.message, name, !a.remove);
    call.done(`${a.remove ? "Reação tirada" : "Reação"} ${shown} em "${c.name}"`, async () => {
      await api.react(c.id, a.message, name, !!a.remove);
      return true;
    });
    return a.remove ? "removed" : "reacted";
  },

  search_emoji: async (a) => searchEmoji(a.search).slice(0, 60).map((n) => `${n} ${emoji(n) ?? "(workspace image)"}`).join("\n") || "No emoji found.",

  suggest_reply: async (a) => {
    const c = await conversationOf(a.conversation);
    return api.suggest(c.id, a.hint ?? "", a.thread);
  },

  open_conversation: async (a) => {
    const c = await conversationOf(a.conversation, true);
    if (a.message) {
      useApp.setState({ view: "chats" });
      await st().jump(c.id, a.message, a.thread ?? "");
    }
    else {
      await st().select(c.id);
      if (a.thread) await st().openThread(a.thread);
    }
    return `showing "${c.name}"`;
  },

  join_huddle: async (a, call) => {
    const c = await conversationOf(a.conversation);
    // A lista pode estar velha: confere com o que o app sabe agora.
    const now = (await api.conversations()).find((x) => x.id === c.id) ?? c;
    st().upsertConversation(now);
    if (!now.huddle) throw new Error(`there is no huddle in progress in "${c.name}"`);
    await call.confirm(
      `Entrar na huddle de "${c.name}"?`,
      [`Quem está: ${now.huddle.participants.map(userName).join(", ")}`, "Abre no Slack, no navegador ou no app oficial. Quem está na huddle vai ver você entrar."],
      "Entrar",
    );
    await api.joinHuddle(c.id);
    if (st().ringing?.channel === c.id) useApp.setState({ ringing: null });
    call.done(`Huddle de "${c.name}" aberta no Slack`);
    return `opened the huddle of "${c.name}" in Slack; the call itself happens there, not in Prosa`;
  },

  ignore_call: async (_, call) => {
    const r = st().ringing;
    if (!r) return "no one is calling";
    useApp.setState({ ringing: null });
    call.done(`Chamada de ${userName(r.from)} ignorada`);
    return `hid the call from ${userName(r.from)}; the huddle goes on, and join_huddle still joins it`;
  },

  list_favorites: async () => {
    online();
    await st().loadSections();
    const name = (id: string) => st().conversations.find((c) => c.id === id)?.name ?? id;
    return st().sections.map((s) => `${s.stars ? "Favorites" : s.name}: ${s.channels.map(name).join(", ") || "empty"}`).join("\n") || "There are no favorites.";
  },

  set_favorite: async (a, call) => {
    const c = await conversationOf(a.conversation);
    const starred = () => !!st().sections.find((s) => s.stars)?.channels.includes(c.id);
    await st().loadSections();
    if (starred() === a.on) return a.on ? "it is already a favorite" : "it is not a favorite";
    const set = async (on: boolean) => {
      if (starred() !== on) await st().toggleStar(c.id);
      if (starred() !== on) throw new Error("Slack refused the change");
    };
    await set(a.on);
    call.done(a.on ? `"${c.name}" nos favoritos` : `"${c.name}" fora dos favoritos`, restore(async () => starred(), a.on, () => set(!a.on)));
    return a.on ? "added to the favorites" : "removed from the favorites";
  },

  // ---------- respostas automáticas ----------
  list_auto_replies: async () => {
    const { ai } = await api.settings();
    const list = (await api.conversations()).filter((c) => c.auto);
    const rules = await Promise.all(list.map(async (c) => `${c.id} "${c.name}": ${(await api.getRule(c.id)).instructions || "(no instructions)"}`));
    return `${ai.paused ? "All paused." : "Active."}\n${rules.join("\n") || "No conversation has automatic replies."}`;
  },

  set_auto_reply: async (a, call) => {
    const c = await conversationOf(a.conversation);
    if (a.on === undefined && a.instructions === undefined) throw new Error('missing "on" or "instructions"');
    const before = await api.getRule(c.id);
    const after = { enabled: a.on ?? before.enabled, instructions: a.instructions ?? before.instructions };
    // Com a resposta ligada, mudar as instruções muda o que a IA manda sozinha.
    if (after.enabled) {
      await call.confirm(before.enabled ? `Mudar as instruções da IA em "${c.name}"?` : `Deixar a IA responder sozinha em "${c.name}"?`, [after.instructions || "Sem instruções próprias: vale o que está em Preferências > IA."], before.enabled ? "Salvar" : "Ligar");
    }
    const write = async (rule: typeof before) => {
      await api.setRule(c.id, rule);
      st().upsertConversation({ ...(st().conversations.find((x) => x.id === c.id) ?? c), auto: rule.enabled });
    };
    await write(after);
    call.done(`Respostas automáticas em "${c.name}": ${after.enabled ? "ligadas" : "desligadas"}`, restore(() => api.getRule(c.id), after, () => write(before)));
    return `automatic replies ${after.enabled ? "on" : "off"} in "${c.name}"`;
  },

  pause_auto_replies: async (a, call) => {
    const { ai } = await api.settings();
    if (ai.paused === a.paused) return a.paused ? "already paused" : "already active";
    const set = async (paused: boolean) => {
      await api.setPaused(paused);
      await st().refreshSettings();
    };
    if (!a.paused) {
      const on = st().conversations.filter((c) => c.auto).map((c) => c.name);
      await call.confirm("Retomar as respostas automáticas da IA?", [on.length ? `Ligadas em: ${on.join(", ")}` : "Nenhuma conversa está ligada."], "Retomar");
    }
    await set(a.paused);
    // Voltar a responder sozinha sempre passa pela pessoa; desfazer só sabe pausar de novo.
    call.done(a.paused ? "IA pausada" : "IA retomada", a.paused ? undefined : restore(async () => (await api.settings()).ai.paused, false, () => set(true)));
    return a.paused ? "paused" : "resumed";
  },

  view_ai_activity: async (a) => {
    const id = a.conversation && (await conversationOf(a.conversation)).id;
    const list = (await api.activity()).filter((x) => !id || x.conversation === id).slice(0, a.limit ?? 50);
    return list.map((x) => `${when(String(x.at > 1e12 ? x.at / 1000 : x.at))} ${x.conversation_name} ${x.kind}${x.incoming ? ` | received: ${readable(x.incoming)}` : ""}${x.reply ? ` | replied: ${readable(x.reply)}` : ""}${x.reason ? ` | ${x.reason}` : ""}`).join("\n") || "The AI has not done anything yet.";
  },

  // ---------- voz ----------
  record_voice_message: async (a, call) => {
    if (a.action === "cancel") {
      await api.audioCancel();
      return "recording discarded";
    }
    if (a.action === "stop") {
      const r = await api.audioStop();
      return `recorded ${Math.round(r.seconds)} s${r.silent ? "; it seems silent, check the microphone" : ""}. Use send_voice_message or record_voice_message with cancel`;
    }
    if (st().recording) throw new Error("the user is already recording a message in the window");
    await call.confirm("Gravar uma mensagem de voz?", ["O microfone fica ligado até parar a gravação."], "Gravar");
    await api.audioStart();
    call.done("Gravação iniciada");
    return "recording; the user can speak now. Use stop when they finish";
  },

  send_voice_message: async (a, call) => {
    const c = await conversationOf(a.conversation, true);
    await call.confirm(`Enviar a mensagem de voz para "${c.name}"?`, THREAD(a.thread), "Enviar");
    await api.audioSend(c.id, a.thread);
    call.done(`Mensagem de voz enviada para "${c.name}"`);
    return `sent to "${c.name}"`;
  },

  // ---------- contas ----------
  view_status: async () => {
    const [o, claude] = await Promise.all([api.overview(), api.claudeStatus()]);
    return show({
      slack: o.connection.state,
      message: o.connection.message,
      workspace: o.session?.team_name,
      user: o.session?.user_name,
      signed_in_workspaces: o.accounts.map((s) => `${s.team_id} ${s.team_name}`),
      ai_ready: o.claude_ready,
      claude,
      version: o.version,
      incoming_huddle_call: ringingText(),
    });
  },

  reconnect: async () => {
    await api.reconnect();
    await st().refreshOverview();
    return `connection: ${st().overview?.connection.state}`;
  },

  sign_in: async (a, call) => {
    if (!a.with_token) {
      await api.loginOpen();
      return "the Slack login window is open; the user finishes there. Use view_status later";
    }
    const typed = await call.ask("Entrar no Slack com token e cookie", [], "Entrar", [
      { key: "token", label: "Token (xoxc-…)", secret: true },
      { key: "cookie", label: "Cookie d (xoxd-…)", secret: true },
    ]);
    const s = await api.loginManual(typed.token, typed.cookie);
    await st().refreshOverview();
    call.done(`Entrou em ${s.team_name}`);
    return `signed in to ${s.team_name} as ${s.user_name}`;
  },

  switch_account: async (a, call) => {
    const { accounts, session } = await api.overview();
    const s = find(accounts, a.workspace, (x) => [x.team_id, x.team_name], "workspace");
    if (s.team_id === session?.team_id) return `already in ${s.team_name}`;
    await api.switchAccount(s.team_id);
    call.done(`Conta trocada para ${s.team_name}`, session ? async () => (await api.switchAccount(session.team_id), true) : undefined);
    return `switched to ${s.team_name}; the conversations take a few seconds to load`;
  },

  sign_out: async (_, call) => {
    const { session } = await api.overview();
    if (!session) throw new Error("there is no account signed in");
    await call.confirm(`Sair de ${session.team_name}?`, ["A sessão guardada neste computador será apagada."], "Sair");
    await api.logout();
    await st().refreshOverview();
    call.done(`Saiu de ${session.team_name}`);
    return `signed out of ${session.team_name}`;
  },

  connect_claude: async (a, call) => {
    if (!a.type_code) {
      await api.claudeLoginStart();
      return "the Claude login page is open in the browser; the user finishes there. If it shows a code, call again with type_code";
    }
    const { code } = await call.ask("Código do login do Claude", ["Cole aqui o código que a página mostrou."], "Enviar", [{ key: "code", label: "Código", secret: true }]);
    await api.claudeLoginCode(code);
    return "code sent; check with view_status";
  },

  set_claude_key: async (a, call) => {
    if (a.delete) {
      await call.confirm("Apagar a chave da API do Claude?", [], "Apagar");
      await api.setClaudeKey("");
    } else {
      const { key } = await call.ask("Chave da API do Claude", ["Fica no cofre de senhas do sistema."], "Salvar", [{ key: "key", label: "Chave (sk-ant-…)", secret: true }]);
      await api.setClaudeKey(key);
    }
    await Promise.all([st().refreshSettings(), st().refreshOverview()]);
    call.done(a.delete ? "Chave do Claude apagada" : "Chave do Claude salva");
    return a.delete ? "deleted" : "saved in the system vault";
  },

  // ---------- preferências ----------
  view_settings: settingsText,

  edit_settings: async (a: Args, call) => {
    const { ai } = await api.settings();
    if (a.signature_on === false && ai.signature_on) await call.confirm("Parar de marcar as mensagens que a IA manda sozinha?", ["Quem recebe não vai saber que a resposta foi automática."], "Parar de marcar");
    await changeSettings("Preferências alteradas", call, (s) => {
      const { launch_at_login, start_minimized, close_to_tray, notifications, ring, raise_on_call, delay_seconds, ...rest } = a;
      const app = Object.fromEntries(Object.entries({ launch_at_login, start_minimized, close_to_tray, notifications, ring, raise_on_call }).filter(([, v]) => v !== undefined));
      return { ...s, ...app, ai: { ...s.ai, ...rest, ...(delay_seconds !== undefined && { delay_secs: delay_seconds }) } };
    });
    return settingsText();
  },

  view_diagnostics: async () => show(await api.diagnostics()),

  undo: undoLast,
};
