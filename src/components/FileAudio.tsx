import { useState } from "react";
import { api } from "../api/commands";
import type { SlackFile } from "../api/types";
import { FileLink } from "./FileImage";
import { Icon } from "./Icon";

/** Mensagem de voz ou áudio: baixa só quando você manda tocar. */
export function FileAudio({ file }: { file: SlackFile }) {
  const [src, setSrc] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");

  const play = async () => {
    setState("loading");
    try {
      setSrc(await api.fileAudio(file.url_private));
    } catch {
      setState("failed");
    }
  };

  if (state === "failed") return <FileLink file={file} />;
  if (src) return <audio className="audio" controls autoPlay src={src} onError={() => setState("failed")} />;
  return (
    <button className="audio-play" onClick={play} disabled={state === "loading"}>
      {state === "loading" ? <span className="spinner" /> : <Icon name="play" size={14} />} {file.title || "Mensagem de voz"}
    </button>
  );
}

export const isAudio = (f: SlackFile) => !!f.url_private && (f.mimetype.startsWith("audio/") || f.subtype === "slack_audio");
