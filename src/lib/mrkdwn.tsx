// Renderiza o mrkdwn do Slack como elementos React (sem innerHTML).
import { Fragment, type ReactNode } from "react";
import { Emoji } from "../components/Emoji";
import { emoji, emojiImage } from "./emoji";

export interface Names {
  user: (id: string) => string;
  channel: (id: string) => string;
  group: (id: string) => { handle: string; name: string } | undefined;
}

export type Token =
  | { t: "text"; v: string }
  | { t: "bold" | "italic" | "strike"; c: Token[] }
  | { t: "code"; v: string }
  | { t: "pre"; v: string }
  | { t: "quote"; c: Token[] }
  | { t: "user"; id: string }
  | { t: "group"; id: string; label: string }
  | { t: "channel"; id: string; name: string }
  | { t: "link"; url: string; label: string }
  | { t: "special"; v: string }
  | { t: "emoji"; v: string; name: string }
  | { t: "br" };

export function unescape(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/** Divide em blocos de código, citações e linhas, e depois o inline de cada linha. */
export function parse(text: string): Token[] {
  const out: Token[] = [];
  const parts = text.split(/```/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      out.push({ t: "pre", v: unescape(part.replace(/^\n/, "")) });
      return;
    }
    const lines = part.split("\n");
    lines.forEach((line, j) => {
      const q = line.match(/^(&gt;|>)\s?(.*)$/);
      if (q) out.push({ t: "quote", c: inline(q[2]) });
      else {
        out.push(...inline(line));
        if (j < lines.length - 1) out.push({ t: "br" });
      }
    });
  });
  return out;
}

const INLINE = /<([^>\s][^>]*)>|`([^`\n]+)`|(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?:;])|(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])|(^|[\s(])~([^~\n]+)~(?=$|[\s).,!?:;])|:([a-z0-9_+\-']+(?:::skin-tone-\d)?):/g;

export function inline(s: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    const idx = m.index ?? 0;
    let start = idx;
    // As marcações de ênfase capturam o espaço antes: ele volta como texto.
    const lead = m[3] ?? m[5] ?? m[7] ?? "";
    if (lead) start += lead.length;
    if (idx > last || lead) out.push({ t: "text", v: unescape(s.slice(last, start)) });
    if (m[1] !== undefined) out.push(angle(m[1]));
    else if (m[2] !== undefined) out.push({ t: "code", v: unescape(m[2]) });
    else if (m[4] !== undefined) out.push({ t: "bold", c: inline(m[4]) });
    else if (m[6] !== undefined) out.push({ t: "italic", c: inline(m[6]) });
    else if (m[8] !== undefined) out.push({ t: "strike", c: inline(m[8]) });
    else if (m[9] !== undefined) {
      const e = emoji(m[9]);
      out.push(e || emojiImage(m[9]) ? { t: "emoji", v: e ?? "", name: m[9] } : { t: "text", v: `:${m[9]}:` });
    }
    last = idx + m[0].length;
  }
  if (last < s.length) out.push({ t: "text", v: unescape(s.slice(last)) });
  // Junta pedaços de texto vizinhos (ex.: emoji desconhecido que voltou a ser texto).
  const merged: Token[] = [];
  for (const t of out) {
    const prev = merged[merged.length - 1];
    if (t.t === "text" && prev?.t === "text") prev.v += t.v;
    else if (!(t.t === "text" && t.v === "")) merged.push(t);
  }
  return merged;
}

function angle(body: string): Token {
  const [target, label] = body.split("|", 2);
  if (target.startsWith("@")) return { t: "user", id: target.slice(1) };
  if (target.startsWith("#")) return { t: "channel", id: target.slice(1), name: label ?? "" };
  if (target.startsWith("!subteam^")) return { t: "group", id: target.slice(9), label: unescape(label ?? "").replace(/^@/, "") };
  if (target.startsWith("!")) {
    const v = target.slice(1).split("^")[0];
    return { t: "special", v: label ?? `@${v}` };
  }
  return { t: "link", url: unescape(target), label: unescape(label ?? target.replace(/^mailto:/, "")) };
}

/** O @ do grupo; se ele não veio na lista, vale o que a mensagem trouxe. */
const groupLabel = (tok: { id: string; label: string }, names: Names) => `@${names.group(tok.id)?.handle || tok.label || "grupo"}`;

/** Só o texto, numa linha, para prévias. */
export function toText(tokens: Token[], names: Names): string {
  return tokens
    .map((tok) => {
      switch (tok.t) {
        case "br":
          return " ";
        case "bold":
        case "italic":
        case "strike":
        case "quote":
          return toText(tok.c, names);
        case "user":
          return `@${names.user(tok.id)}`;
        case "group":
          return groupLabel(tok, names);
        case "channel":
          return `#${tok.name || names.channel(tok.id)}`;
        case "link":
          return tok.label;
        case "emoji":
          return tok.v || `:${tok.name}:`;
        default:
          return tok.v;
      }
    })
    .join("");
}

export function render(tokens: Token[], names: Names): ReactNode[] {
  return tokens.map((tok, i) => {
    switch (tok.t) {
      case "text":
        return <Fragment key={i}>{tok.v}</Fragment>;
      case "br":
        return <br key={i} />;
      case "bold":
        return <strong key={i}>{render(tok.c, names)}</strong>;
      case "italic":
        return <em key={i}>{render(tok.c, names)}</em>;
      case "strike":
        return <s key={i}>{render(tok.c, names)}</s>;
      case "code":
        return <code key={i}>{tok.v}</code>;
      case "pre":
        return <pre key={i}>{tok.v}</pre>;
      case "quote":
        return <blockquote key={i}>{render(tok.c, names)}</blockquote>;
      case "user":
        return <span key={i} className="mention">@{names.user(tok.id)}</span>;
      case "group":
        return <span key={i} className="mention" title={names.group(tok.id)?.name}>{groupLabel(tok, names)}</span>;
      case "channel":
        return <span key={i} className="mention">#{tok.name || names.channel(tok.id)}</span>;
      case "special":
        return <span key={i} className="mention special">{tok.v}</span>;
      case "emoji":
        return <Emoji key={i} name={tok.name} />;
      case "link":
        return (
          <a key={i} href={tok.url} target="_blank" rel="noreferrer">
            {tok.label}
          </a>
        );
    }
  });
}
