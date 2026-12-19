import { describe, expect, it } from "vitest";
import { ago, dayLabel, initials } from "./format";

describe("formatação", () => {
  it("dias", () => {
    const now = new Date(2026, 11, 19, 15, 0);
    const ts = (d: Date) => String(d.getTime() / 1000);
    expect(dayLabel(ts(new Date(2026, 11, 19, 9)), now)).toBe("Hoje");
    expect(dayLabel(ts(new Date(2026, 11, 18, 23)), now)).toBe("Ontem");
    expect(dayLabel(ts(new Date(2026, 2, 12)), now)).toBe("12 de mar");
    expect(dayLabel(ts(new Date(2025, 2, 12)), now)).toBe("12 de mar de 2025");
  });
  it("iniciais e tempo", () => {
    expect(initials("Ana Maria Souza")).toBe("AS");
    expect(initials("bia")).toBe("B");
    expect(ago(1000, 1030)).toBe("agora");
    expect(ago(1000, 1000 + 7200)).toBe("há 2 h");
  });
});
