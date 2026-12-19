// Emojis com os nomes do Slack, mais os próprios do workspace (imagens).
import data from "@emoji-mart/data/sets/15/native.json";

interface Entry {
  name: string;
  keywords: string[];
  skins: { native: string }[];
}
const emojis = data.emojis as unknown as Record<string, Entry>;
const aliases = data.aliases as unknown as Record<string, string>;

let custom: Record<string, string> = {};

/** Só aceita imagens https; "alias:nome" aponta para outro emoji. */
export function setCustomEmoji(list: Record<string, string>) {
  custom = list;
}

export function emoji(name: string): string | null {
  const [base, tone] = name.split("::skin-tone-");
  if (base === "simple_smile") return "🙂";
  const e = lookup(emojis, base) ?? lookup(emojis, lookup(aliases, base) ?? "");
  if (e) return (tone && e.skins[Number(tone) - 1]?.native) || e.skins[0].native;
  const alias = lookup(custom, base);
  return alias?.startsWith("alias:") && alias.slice(6) !== base ? emojiNative(alias.slice(6)) : null;
}

/** Endereço da imagem de um emoji próprio do workspace. */
export function emojiImage(name: string, depth = 0): string | null {
  const v = lookup(custom, name.split("::")[0]);
  if (!v) return null;
  if (v.startsWith("alias:")) return depth < 3 ? emojiImage(v.slice(6), depth + 1) : null;
  return v.startsWith("https://") ? v : null;
}

function emojiNative(name: string): string | null {
  const e = lookup(emojis, name) ?? lookup(emojis, lookup(aliases, name) ?? "");
  return e ? e.skins[0].native : null;
}

function lookup<T>(o: Record<string, T>, k: string): T | undefined {
  return Object.hasOwn(o, k) ? o[k] : undefined;
}

const COMMON =
  "+1 white_check_mark eyes pray raised_hands clap heart tada rocket fire joy smile slightly_smiling_face wink blush thinking_face sweat_smile sob open_mouth grimacing face_with_rolling_eyes partying_face sunglasses saluting_face ok_hand muscle wave handshake point_up -1 x warning question exclamation bulb memo calendar coffee bug 100 star sparkles zap hourglass pushpin lock heavy_plus_sign large_green_circle red_circle".split(" ");

/** Nomes para o seletor: os mais usados sem busca, ou os que combinam com ela. */
export function searchEmoji(query: string): string[] {
  const q = query.trim().toLowerCase().replace(/^:|:$/g, "");
  const own = Object.keys(custom);
  if (!q) return [...COMMON, ...own.slice(0, 80)];
  const found = Object.entries(emojis)
    .filter(([id, e]) => id.includes(q) || e.name.toLowerCase().includes(q) || e.keywords.some((k) => k.startsWith(q)))
    .map(([id]) => id);
  return [...own.filter((n) => n.includes(q)), ...found].slice(0, 120);
}
