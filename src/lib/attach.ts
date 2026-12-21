/** Anexos do campo de mensagem: o que dá para enviar e como aparece. */

/** O Slack aceita até 10 arquivos por mensagem. */
export const MAX_FILES = 10;
/** Os bytes passam pela ponte com o Rust em base64: acima disso, fica pesado demais. */
export const MAX_BYTES = 100 * 1024 * 1024;

export interface Attachment {
  id: string;
  name: string;
  size: number;
  type: string;
  /** data:…;base64,… — serve de prévia e é o que vai para o envio. */
  url: string;
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp" };

/** Nome para o que veio sem nome (imagem colada da área de transferência, por exemplo). */
export function attachmentName(name: string, type: string, now = new Date()): string {
  if (name.trim() && !/^image\.(png|jpe?g|gif|webp)$/i.test(name.trim())) return name.trim();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
  const kind = type.startsWith("image/") ? "Imagem" : "Arquivo";
  const ext = EXT[type] ?? (name.match(/\.(\w+)$/)?.[1] || (type.startsWith("image/") ? type.slice(6) : "bin"));
  return `${kind} ${stamp}.${ext}`;
}

/** O conteúdo em base64, sem o cabeçalho do data URL. */
export const base64Of = (url: string) => url.slice(url.indexOf(",") + 1);

export const isImage = (a: Pick<Attachment, "type">) => a.type.startsWith("image/");

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/** Separa o que cabe do que fica de fora, com o motivo para avisar a pessoa. */
export function admit<T extends { name: string; size: number }>(current: number, incoming: T[]): { ok: T[]; problem: string | null } {
  const room = Math.max(0, MAX_FILES - current);
  const big = incoming.filter((f) => f.size > MAX_BYTES);
  const empty = incoming.filter((f) => f.size === 0);
  const fit = incoming.filter((f) => f.size > 0 && f.size <= MAX_BYTES);
  const ok = fit.slice(0, room);
  const problems = [
    ...(big.length ? [`${big.map((f) => `"${f.name}"`).join(", ")} passa de ${sizeText(MAX_BYTES)}.`] : []),
    ...(empty.length ? [`${empty.map((f) => `"${f.name}"`).join(", ")} está vazio.`] : []),
    ...(fit.length > room ? [`Dá para enviar até ${MAX_FILES} arquivos por mensagem.`] : []),
  ];
  return { ok, problem: problems.length ? problems.join(" ") : null };
}

export function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () =>
      resolve({ id: crypto.randomUUID(), name: attachmentName(file.name, file.type), size: file.size, type: file.type || "application/octet-stream", url: String(r.result) });
    r.onerror = () => reject(new Error(`Não deu para ler "${file.name}".`));
    r.readAsDataURL(file);
  });
}
