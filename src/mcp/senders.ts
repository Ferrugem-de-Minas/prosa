/**
 * Programas que a pessoa autorizou a enviar sem confirmar cada mensagem.
 * Quem autoriza é ela, na janela, vendo as conversas. Aqui fica só o resumo do código, nunca o código.
 */
import { Cell } from "./bridge";

export interface Sender {
  hash: string;
  name: string;
  conversations: { id: string; name: string }[];
  /** Horário dos envios da última hora. */
  sent: number[];
}

const KEY = "prosa.senders";
const HOUR = 3_600_000;
export const MAX_PER_HOUR = 30;

function read(): Sender[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

export const senders = new Cell<Sender[]>(read());

function save(list: Sender[]) {
  senders.set(list);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Sem armazenamento, vale só enquanto o app estiver aberto.
  }
}

async function digest(code: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Autorizar de novo com o mesmo nome troca a autorização antiga. */
export async function authorize(name: string, conversations: Sender["conversations"]): Promise<string> {
  const code = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  save([...senders.get().filter((s) => s.name !== name), { hash: await digest(code), name, conversations, sent: [] }]);
  return code;
}

export function revoke(name?: string): number {
  const before = senders.get();
  const kept = name ? before.filter((s) => s.name !== name) : [];
  save(kept);
  return before.length - kept.length;
}

/** O nome de quem pode enviar agora nesta conversa, já contando este envio; `null` quando é preciso confirmar. */
export async function use(code: string, conversation: string, now = Date.now()): Promise<string | null> {
  const hash = await digest(code);
  const sender = senders.get().find((s) => s.hash === hash);
  if (!sender || !sender.conversations.some((c) => c.id === conversation)) return null;
  const recent = sender.sent.filter((t) => now - t < HOUR);
  if (recent.length >= MAX_PER_HOUR) return null;
  save(senders.get().map((s) => (s.hash === hash ? { ...s, sent: [...recent, now] } : s)));
  return sender.name;
}
