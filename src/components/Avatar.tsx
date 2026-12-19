import { useState } from "react";
import { hue, initials } from "../lib/format";

export function Avatar({ id, name, url, size = 36 }: { id: string; name: string; url?: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.28) };
  if (url && !broken) {
    return <img className="avatar" src={url} alt="" style={style} onError={() => setBroken(true)} />;
  }
  return (
    <span className="avatar initials" style={{ ...style, fontSize: size * 0.38, background: `hsl(${hue(id)} 45% 42%)` }}>
      {initials(name)}
    </span>
  );
}
