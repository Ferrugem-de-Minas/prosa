import { useState } from "react";
import { hue, initials } from "../lib/format";

/** `online`: verdadeiro mostra a bolinha verde, falso a bolinha vazia de ausente; sem valor, nada. */
export function Avatar({ id, name, url, size = 36, online }: { id: string; name: string; url?: string; size?: number; online?: boolean }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.28) };
  const face =
    url && !broken ? (
      <img className="avatar" src={url} alt="" style={style} onError={() => setBroken(true)} />
    ) : (
      <span className="avatar initials" style={{ ...style, fontSize: size * 0.38, background: `hsl(${hue(id)} 45% 42%)` }}>
        {initials(name)}
      </span>
    );
  if (online === undefined) return face;
  const dot = Math.max(8, Math.round(size * 0.36));
  return (
    <span className="avatar-wrap" style={{ width: size, height: size }}>
      {face}
      <span className={`presence ${online ? "on" : "off"}`} style={{ width: dot, height: dot }} role="img" aria-label={online ? "Ativo" : "Ausente"} title={online ? "Ativo" : "Ausente"} />
    </span>
  );
}
