import { useEffect, useState } from "react";
import { api } from "../api/commands";
import type { SlackFile } from "../api/types";
import { Icon } from "./Icon";

/** Miniatura de imagem. O Slack exige a sessão, então quem baixa é o backend. */
export function FileImage({ file }: { file: SlackFile }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .fileImage(file.thumb_360)
      .then((s) => alive && setSrc(s))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [file.thumb_360]);

  const label = file.title || file.name;
  if (failed) return <FileLink file={file} />;
  // O tamanho já vem na mensagem: a lista não pula quando a imagem chega.
  return (
    <a className="file-image" href={file.permalink} target="_blank" rel="noreferrer" title={label} style={{ width: file.thumb_360_w || 240, aspectRatio: `${file.thumb_360_w || 240} / ${file.thumb_360_h || 180}` }}>
      {src ? <img src={src} alt={label} /> : <span className="spinner" />}
    </a>
  );
}

export function FileLink({ file }: { file: SlackFile }) {
  return (
    <a className="file" href={file.permalink} target="_blank" rel="noreferrer">
      <Icon name="file" size={16} /> {file.title || file.name || "Arquivo"}
    </a>
  );
}
