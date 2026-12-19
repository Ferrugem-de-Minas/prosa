import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../api/commands";
import type { Recording } from "../api/types";
import { Icon } from "../components/Icon";
import { useApp } from "../state/store";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Grava, deixa ouvir e só envia quando você manda. Sair da conversa descarta. */
export function VoiceRecorder({ channel, threadTs, onClose }: { channel: string; threadTs?: string; onClose: () => void }) {
  const [phase, setPhase] = useState<"starting" | "recording" | "ready" | "sending">("starting");
  const [clip, setClip] = useState<Recording | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const stopping = useRef(false);

  const fail = (e: unknown) => {
    useApp.getState().notify(errorText(e), "error");
    onClose();
  };

  const stop = async () => {
    if (stopping.current) return;
    stopping.current = true;
    try {
      setClip(await api.audioStop());
      setPhase("ready");
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const unlisten = [listen<number>("audio-level", (e) => alive && setLevel(e.payload)), listen("audio-ended", () => alive && stop())];
    Promise.all(unlisten)
      .then(() => (alive ? api.audioStart() : undefined))
      .then(() => {
        if (!alive) return;
        setPhase("recording");
        const t0 = Date.now();
        timer = setInterval(() => !stopping.current && setSeconds((Date.now() - t0) / 1000), 200);
      })
      .catch((e) => alive && fail(e));
    return () => {
      alive = false;
      clearInterval(timer);
      unlisten.forEach((p) => p.then((f) => f()));
      api.audioCancel().catch(() => {});
    };
    // Uma gravação por montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = async () => {
    setPhase("sending");
    try {
      await api.audioSend(channel, threadTs);
      onClose();
      useApp.getState().backToPresent();
    } catch (e) {
      useApp.getState().notify(errorText(e), "error");
      setPhase("ready");
    }
  };

  return (
    <div className="voice" role="group" aria-label="Mensagem de voz">
      <button className="icon-btn" onClick={onClose} disabled={phase === "sending"} title="Descartar" aria-label="Descartar gravação">
        <Icon name="trash" size={16} />
      </button>
      {clip ? (
        <>
          <audio className="audio" controls src={clip.url} />
          {clip.silent && <span className="voice-warn">O microfone não captou som. Confira qual está escolhido no sistema.</span>}
          <span className="spacer" />
          <button className="send" onClick={send} disabled={phase === "sending"} aria-label="Enviar áudio" title="Enviar áudio">
            {phase === "sending" ? <span className="spinner" /> : <Icon name="send" size={16} />}
          </button>
        </>
      ) : (
        <>
          <span className="voice-dot" />
          <span className="voice-time">{clock(seconds)}</span>
          <span className="voice-level">
            <span style={{ width: `${Math.min(100, Math.sqrt(level) * 110)}%` }} />
          </span>
          <button onClick={stop} disabled={phase !== "recording"}>
            <Icon name="check" size={14} /> Pronto
          </button>
        </>
      )}
    </div>
  );
}
