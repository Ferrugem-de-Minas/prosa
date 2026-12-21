import { useEffect } from "react";
import { api, errorText } from "../api/commands";
import type { ConversationView, Room } from "../api/types";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { ago } from "../lib/format";
import { useApp } from "../state/store";

/** O Prosa não faz chamadas: Entrar abre a huddle no Slack, no navegador ou no app oficial. */
export async function joinHuddle(channel: string) {
  try {
    await api.joinHuddle(channel);
    useApp.getState().notify("Abrindo a huddle no Slack…");
  } catch (e) {
    useApp.getState().notify(errorText(e), "error");
  }
}

/** "Ana", "Ana e Bruno", "Ana, Bruno e mais 2". */
export function peopleText(ids: string[], name: (id: string) => string): string {
  const names = ids.map(name);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} e ${names[1]}`;
  return `${names[0]}, ${names[1]} e mais ${names.length - 2}`;
}

export const roomActive = (r: Room) => !r.has_ended && r.date_end <= 0 && r.participants.length > 0;

/** Faixa no alto da conversa enquanto há huddle nela. */
export function HuddleBanner({ c }: { c: ConversationView }) {
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.overview?.session?.user_id);
  const h = c.huddle;
  if (!h) return null;
  const name = (id: string) => (id === me ? "você" : (users[id]?.name ?? id));
  return (
    <div className="huddle-banner">
      <Icon name="headphones" size={15} />
      <span className="huddle-faces">
        {h.participants.slice(0, 4).map((id) => (
          <Avatar key={id} id={id} name={users[id]?.name ?? id} url={users[id]?.avatar} size={20} />
        ))}
      </span>
      <span>
        <b>Huddle em andamento</b> com {peopleText(h.participants, name)}
        {h.started > 0 && <span className="muted"> · começou {ago(h.started)}</span>}
      </span>
      <button className="primary small" onClick={() => joinHuddle(c.id)} title="Abre a huddle no Slack">
        Entrar
      </button>
    </div>
  );
}

/** A mensagem que o Slack deixa na conversa quando uma huddle começa. */
export function HuddleCard({ room, channel }: { room: Room; channel: string }) {
  const users = useApp((s) => s.users);
  const live = useApp((s) => !!s.conversations.find((c) => c.id === channel)?.huddle);
  const name = (id: string) => users[id]?.name ?? id;
  const active = roomActive(room) && live;
  const minutes = room.date_end > room.date_start && room.date_start > 0 ? Math.max(1, Math.round((room.date_end - room.date_start) / 60)) : 0;
  return (
    <div className={`huddle-card ${active ? "live" : ""}`}>
      <Icon name="headphones" size={15} />
      <span>
        {active ? (
          <>
            <b>Huddle em andamento</b> com {peopleText(room.participants, name)}
          </>
        ) : (
          <>
            <b>Huddle encerrada</b>
            {minutes > 0 && ` · durou ${minutes} min`}
          </>
        )}
      </span>
      {active && (
        <button className="primary small" onClick={() => joinHuddle(channel)}>
          Entrar
        </button>
      )}
    </div>
  );
}

/** Quanto tempo o aviso da chamada fica aberto se ninguém fizer nada. */
const RING_FOR_MS = 30_000;

/** Toque de chamada, sem arquivo de som: dois bipes a cada 2,5 s até parar. */
function startRing(): () => void {
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
  } catch {
    return () => {};
  }
  const beep = (at: number, freq: number) => {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.12, at + 0.02);
    gain.gain.setValueAtTime(0.12, at + 0.32);
    gain.gain.linearRampToValueAtTime(0, at + 0.4);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.42);
  };
  const ring = () => {
    if (!ctx) return;
    const t = ctx.currentTime + 0.05;
    beep(t, 660);
    beep(t + 0.5, 880);
  };
  ring();
  const timer = setInterval(ring, 2500);
  return () => {
    clearInterval(timer);
    ctx?.close().catch(() => {});
    ctx = null;
  };
}

/** O aviso de que alguém está chamando você: Entrar abre no Slack, Ignorar só esconde. */
export function IncomingCall() {
  const r = useApp((s) => s.ringing);
  const user = useApp((s) => (r ? s.users[r.from] : undefined));
  const ring = useApp((s) => s.settings?.ring ?? true);

  useEffect(() => {
    if (!r) return;
    const stopSound = ring ? startRing() : () => {};
    const timeout = setTimeout(() => {
      if (useApp.getState().ringing === r) useApp.setState({ ringing: null });
    }, RING_FOR_MS);
    return () => {
      stopSound();
      clearTimeout(timeout);
    };
  }, [r, ring]);

  if (!r) return null;
  const name = user?.name ?? r.from;
  const dismiss = () => useApp.setState({ ringing: null });
  return (
    <div className="incoming-call" role="alertdialog" aria-label={`${name} está chamando você`}>
      <span className="incoming-face">
        <Avatar id={r.from} name={name} url={user?.avatar} size={40} />
      </span>
      <div className="incoming-text">
        <b>{name}</b>
        <span>
          <Icon name="headphones" size={13} /> {r.conversation ? `chamando para uma huddle em ${r.conversation}` : "está chamando você para uma huddle"}
        </span>
      </div>
      <div className="incoming-actions">
        <button onClick={dismiss} title="Esconde o aviso. A huddle continua e dá para entrar depois.">
          Ignorar
        </button>
        <button
          className="primary"
          onClick={() => {
            dismiss();
            joinHuddle(r.channel);
          }}
        >
          Entrar
        </button>
      </div>
    </div>
  );
}
