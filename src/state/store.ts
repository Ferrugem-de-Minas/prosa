import { create } from "zustand";
import { api, errorText } from "../api/commands";
import type { Activity, ClaudeStatus, ConversationView, Group, InboxItem, Message, Overview, Ring, Section, SettingsView, UserView } from "../api/types";

interface ThreadState {
  ts: string;
  messages: Message[];
  loading: boolean;
  /** Resposta a destacar, quando se chega por uma busca. */
  focus?: string;
}

interface AppStore {
  overview: Overview | null;
  bootError: string | null;
  claude: ClaudeStatus | null;
  conversations: ConversationView[];
  users: Record<string, UserView>;
  groups: Record<string, Group>;
  /** Pessoa -> ativa (online) agora. Quem não está aqui, o Slack ainda não contou. */
  presence: Record<string, boolean>;
  selectedId: string | null;
  messages: Message[];
  loading: boolean;
  hasMore: boolean;
  loadingOlder: boolean;
  thread: ThreadState | null;
  typing: Record<string, { user: string; until: number }>;
  activity: Activity[];
  unseenActivity: number;
  /** A atividade do Slack: menções, diretas, respostas nas suas threads e reações. */
  inbox: InboxItem[];
  /** O que aparece na área principal: a conversa escolhida ou a tela de atividade. */
  view: "chats" | "inbox";
  settings: SettingsView | null;
  panel: "activity" | null;
  settingsOpen: boolean;
  ruleEditing: string | null;
  /** Busca aberta; com `scope`, só naquela conversa. */
  search: { scope: string | null } | null;
  sections: Section[];
  /** Mensagem antiga em exibição: a lista mostra o que há em volta dela, não o presente. */
  past: string | null;
  /** Só uma gravação por vez: onde ela está acontecendo. */
  recording: string | null;
  /** Alguém chamando você para uma huddle agora. */
  ringing: Ring | null;
  toast: { text: string; tone: "info" | "error" } | null;

  refreshOverview: () => Promise<void>;
  loadWorkspace: () => Promise<void>;
  select: (id: string) => Promise<void>;
  loadOlder: () => Promise<void>;
  jump: (id: string, ts: string, threadTs: string) => Promise<void>;
  backToPresent: () => void;
  openPerson: (user: string) => Promise<void>;
  loadSections: () => Promise<void>;
  toggleStar: (id: string) => Promise<void>;
  openThread: (ts: string, focus?: string) => Promise<void>;
  closeThread: () => void;
  upsertConversation: (c: ConversationView) => void;
  onMessage: (channel: string, m: Message) => void;
  onChanged: (channel: string, m: Message) => void;
  onDeleted: (channel: string, ts: string) => void;
  onReaction: (channel: string, ts: string, user: string, name: string, added: boolean) => void;
  onActivity: (a: Activity) => void;
  loadInbox: () => Promise<void>;
  /** Marca itens da atividade como lidos; sem ids, todos. */
  readInbox: (ids?: string[]) => Promise<void>;
  refreshSettings: () => Promise<void>;
  notify: (text: string, tone?: "info" | "error") => void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

function applyMessage(list: Message[], m: Message): Message[] {
  if (m.thread_ts && m.thread_ts !== m.ts) {
    return list.map((x) => (x.ts === m.thread_ts ? { ...x, reply_count: x.reply_count + 1 } : x));
  }
  return list.some((x) => x.ts === m.ts) ? list : [...list, m];
}

function applyReaction(list: Message[], ts: string, user: string, name: string, added: boolean): Message[] {
  return list.map((m) => {
    if (m.ts !== ts) return m;
    let reactions = m.reactions.map((r) => ({ ...r, users: [...r.users] }));
    const r = reactions.find((x) => x.name === name);
    if (added) {
      if (r && !r.users.includes(user)) {
        r.count++;
        r.users.push(user);
      } else if (!r) reactions.push({ name, count: 1, users: [user] });
    } else if (r) {
      r.users = r.users.filter((u) => u !== user);
      r.count = Math.max(0, r.count - 1);
    }
    reactions = reactions.filter((x) => x.count > 0);
    return { ...m, reactions };
  });
}

export const useApp = create<AppStore>((set, get) => ({
  overview: null,
  bootError: null,
  claude: null,
  conversations: [],
  users: {},
  presence: {},
  groups: {},
  selectedId: null,
  messages: [],
  loading: false,
  hasMore: false,
  loadingOlder: false,
  thread: null,
  typing: {},
  activity: [],
  unseenActivity: 0,
  inbox: [],
  view: "chats",
  settings: null,
  panel: null,
  settingsOpen: false,
  ruleEditing: null,
  search: null,
  sections: [],
  past: null,
  recording: null,
  ringing: null,
  toast: null,

  refreshOverview: async () => set({ overview: await api.overview() }),

  loadWorkspace: async () => {
    const [conversations, users, groups, activity, presence, inbox] = await Promise.all([api.conversations(), api.users(), api.groups(), api.activity(), api.presence(), api.inbox()]);
    set((s) => ({
      inbox,
      conversations,
      users: Object.fromEntries(users.map((u) => [u.id, u])),
      groups: Object.fromEntries(groups.map((g) => [g.id, g])),
      activity,
      presence: { ...s.presence, ...presence },
    }));
    const { selectedId } = get();
    if (selectedId && !conversations.some((c) => c.id === selectedId)) set({ selectedId: null, messages: [] });
  },

  select: async (id) => {
    set({ view: "chats", selectedId: id, messages: [], loading: true, hasMore: false, loadingOlder: false, thread: null, past: null });
    try {
      const page = await api.open(id);
      if (get().selectedId === id && !get().past) set({ messages: page.messages, hasMore: page.has_more, loading: false });
      set((s) => ({ conversations: s.conversations.map((c) => (c.id === id ? { ...c, unread: 0, mentions: 0 } : c)) }));
    } catch (e) {
      if (get().selectedId === id) set({ loading: false });
      get().notify(errorText(e), "error");
    }
  },

  jump: async (id, ts, threadTs) => {
    const target = threadTs || ts;
    set({ selectedId: id, messages: [], loading: true, hasMore: false, loadingOlder: false, thread: null, past: target });
    try {
      const page = await api.around(id, target);
      if (get().selectedId !== id || get().past !== target) return;
      set({ messages: page.messages, hasMore: page.has_more, loading: false });
      if (threadTs) await get().openThread(threadTs, ts);
    } catch (e) {
      if (get().past === target) set({ loading: false });
      get().notify(errorText(e), "error");
    }
  },
  backToPresent: () => {
    const { selectedId, past } = get();
    if (selectedId && past) get().select(selectedId);
  },

  openPerson: async (user) => {
    const known = get().conversations.find((c) => c.kind === "direct" && c.user === user);
    if (known) return get().select(known.id);
    try {
      const c = await api.openDirect(user);
      get().upsertConversation(c);
      await get().select(c.id);
    } catch (e) {
      get().notify(errorText(e), "error");
    }
  },

  loadSections: async () => {
    try {
      set({ sections: await api.sections() });
    } catch (e) {
      get().notify(`Não consegui carregar os favoritos. ${errorText(e)}`, "error");
    }
  },
  toggleStar: async (id) => {
    const before = get().sections;
    const stars = before.find((s) => s.stars) ?? { name: "Favoritos", stars: true, channels: [] };
    const on = !stars.channels.includes(id);
    const next = { ...stars, channels: on ? [...stars.channels, id] : stars.channels.filter((c) => c !== id) };
    set({ sections: [next, ...before.filter((s) => !s.stars)] });
    try {
      await api.setStar(id, on);
    } catch (e) {
      set({ sections: before });
      get().notify(errorText(e), "error");
    }
  },

  loadOlder: async () => {
    const { selectedId: id, messages, hasMore, loadingOlder } = get();
    if (!id || !messages.length || !hasMore || loadingOlder) return;
    set({ loadingOlder: true });
    try {
      const first = messages[0].ts;
      const page = await api.older(id, first);
      // Trocou de conversa, ou saltou para outro ponto dela, enquanto buscava.
      if (get().selectedId !== id || get().messages[0]?.ts !== first) return;
      set((s) => {
        const known = new Set(s.messages.map((m) => m.ts));
        const older = page.messages.filter((m) => !known.has(m.ts));
        return { messages: [...older, ...s.messages], hasMore: page.has_more && older.length > 0, loadingOlder: false };
      });
    } catch (e) {
      // Sem insistir sozinho: o botão "Carregar mensagens anteriores" continua no topo.
      if (get().selectedId === id) set({ loadingOlder: false });
      get().notify(errorText(e), "error");
    }
  },

  openThread: async (ts, focus) => {
    const id = get().selectedId;
    if (!id) return;
    set({ thread: { ts, messages: [], loading: true, focus } });
    try {
      const messages = await api.thread(id, ts);
      if (get().thread?.ts === ts) set({ thread: { ts, messages, loading: false, focus } });
    } catch (e) {
      get().notify(errorText(e), "error");
      set({ thread: null });
    }
  },
  closeThread: () => set({ thread: null }),

  upsertConversation: (c) =>
    set((s) => {
      const exists = s.conversations.some((x) => x.id === c.id);
      const fixed = s.selectedId === c.id ? { ...c, unread: 0, mentions: 0 } : c;
      return { conversations: exists ? s.conversations.map((x) => (x.id === c.id ? fixed : x)) : [...s.conversations, fixed] };
    }),

  onMessage: (channel, m) =>
    set((s) => {
      const typing = { ...s.typing };
      if (typing[channel]?.user === m.user) delete typing[channel];
      const next: Partial<AppStore> = { typing };
      // Vendo o passado, a mensagem nova não é vizinha da última da tela: fica para a volta.
      const reply = !!m.thread_ts && m.thread_ts !== m.ts;
      if (s.selectedId === channel && (!s.past || reply)) next.messages = applyMessage(s.messages, m);
      if (s.thread && s.selectedId === channel && m.thread_ts === s.thread.ts && !s.thread.messages.some((x) => x.ts === m.ts)) {
        next.thread = { ...s.thread, messages: [...s.thread.messages, m] };
      }
      return next;
    }),
  onChanged: (channel, m) =>
    set((s) =>
      s.selectedId === channel
        ? {
            messages: s.messages.map((x) => (x.ts === m.ts ? { ...x, ...m } : x)),
            thread: s.thread && { ...s.thread, messages: s.thread.messages.map((x) => (x.ts === m.ts ? { ...x, ...m } : x)) },
          }
        : {},
    ),
  onDeleted: (channel, ts) =>
    set((s) => {
      if (s.selectedId !== channel) return {};
      const reply = s.thread?.messages.some((x) => x.ts === ts && x.ts !== s.thread!.ts);
      return {
        messages: s.messages.filter((x) => x.ts !== ts).map((x) => (reply && x.ts === s.thread!.ts ? { ...x, reply_count: Math.max(0, x.reply_count - 1) } : x)),
        thread: s.thread && { ...s.thread, messages: s.thread.messages.filter((x) => x.ts !== ts) },
      };
    }),
  onReaction: (channel, ts, user, name, added) =>
    set((s) =>
      s.selectedId === channel
        ? {
            messages: applyReaction(s.messages, ts, user, name, added),
            thread: s.thread && { ...s.thread, messages: applyReaction(s.thread.messages, ts, user, name, added) },
          }
        : {},
    ),
  onActivity: (a) =>
    set((s) => ({ activity: [a, ...s.activity].slice(0, 300), unseenActivity: s.panel === "activity" ? 0 : s.unseenActivity + 1 })),

  loadInbox: async () => {
    try {
      set({ inbox: await api.inbox() });
    } catch {
      // Sem conexão ainda: a lista chega com o próximo aviso do Rust.
    }
  },
  readInbox: async (ids = []) => {
    const all = !ids.length;
    set((s) => ({ inbox: s.inbox.map((i) => (all || ids.includes(i.id) ? { ...i, read: true } : i)) }));
    try {
      await api.readInbox(ids);
    } catch (e) {
      get().notify(errorText(e), "error");
      get().loadInbox();
    }
  },

  refreshSettings: async () => set({ settings: await api.settings() }),

  notify: (text, tone = "info") => {
    clearTimeout(toastTimer);
    set({ toast: { text, tone } });
    toastTimer = setTimeout(() => set({ toast: null }), 4500);
  },
}));

export const useSelected = () => useApp((s) => s.conversations.find((c) => c.id === s.selectedId) ?? null);
