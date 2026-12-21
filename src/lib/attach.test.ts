import { expect, it } from "vitest";
import { admit, attachmentName, base64Of, MAX_BYTES, MAX_FILES, sizeText } from "./attach";

it("dá nome à imagem colada e mantém o nome de quem já tem", () => {
  const now = new Date(2026, 11, 21, 9, 5, 7);
  expect(attachmentName("image.png", "image/png", now)).toBe("Imagem 2026-12-21 09.05.07.png");
  expect(attachmentName("", "image/jpeg", now)).toBe("Imagem 2026-12-21 09.05.07.jpg");
  expect(attachmentName("", "", now)).toBe("Arquivo 2026-12-21 09.05.07.bin");
  expect(attachmentName(" relatório.pdf ", "application/pdf", now)).toBe("relatório.pdf");
});

it("tira o cabeçalho do data URL", () => {
  expect(base64Of("data:image/png;base64,aGVsbG8=")).toBe("aGVsbG8=");
});

it("mostra o tamanho do jeito de ler", () => {
  expect(sizeText(900)).toBe("900 B");
  expect(sizeText(2048)).toBe("2 KB");
  expect(sizeText(1.5 * 1024 * 1024)).toBe("1,5 MB");
});

it("aceita até o limite e explica o que ficou de fora", () => {
  const f = (name: string, size = 10) => ({ name, size });
  expect(admit(0, [f("a"), f("b")])).toEqual({ ok: [f("a"), f("b")], problem: null });
  const full = admit(MAX_FILES - 1, [f("a"), f("b")]);
  expect(full.ok).toEqual([f("a")]);
  expect(full.problem).toContain(`até ${MAX_FILES}`);
  const odd = admit(0, [f("grande", MAX_BYTES + 1), f("vazio", 0), f("ok")]);
  expect(odd.ok).toEqual([f("ok")]);
  expect(odd.problem).toContain('"grande"');
  expect(odd.problem).toContain('"vazio" está vazio');
});
