const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function tsDate(ts: string): Date {
  return new Date(parseFloat(ts) * 1000);
}

export function time(ts: string): string {
  const d = tsDate(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "Hoje", "Ontem" ou "12 de mar" (com o ano se não for o atual). */
export function dayLabel(ts: string, now = new Date()): string {
  const d = tsDate(ts);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Ontem";
  const base = `${d.getDate()} de ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} de ${d.getFullYear()}`;
}

export function sameDay(a: string, b: string): boolean {
  return tsDate(a).toDateString() === tsDate(b).toDateString();
}

export function ago(seconds: number, now = Date.now() / 1000): string {
  const d = Math.max(0, Math.floor(now - seconds));
  if (d < 60) return "agora";
  if (d < 3600) return `há ${Math.floor(d / 60)} min`;
  if (d < 86400) return `há ${Math.floor(d / 3600)} h`;
  return `há ${Math.floor(d / 86400)} d`;
}

/** Iniciais para o avatar quando não há foto. */
export function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Cor estável por pessoa, bem espalhada no círculo (ids parecidos ganham cores diferentes). */
export function hue(id: string): number {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return Math.round(((h >>> 0) * 0.618033988749895) % 1 * 360);
}
