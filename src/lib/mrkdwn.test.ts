import { describe, expect, it } from "vitest";
import { inline, parse } from "./mrkdwn";

describe("mrkdwn", () => {
  it("menções, links e canais", () => {
    expect(inline("oi <@U1>, veja <https://x.com|aqui> em <#C1|geral>")).toEqual([
      { t: "text", v: "oi " },
      { t: "user", id: "U1" },
      { t: "text", v: ", veja " },
      { t: "link", url: "https://x.com", label: "aqui" },
      { t: "text", v: " em " },
      { t: "channel", id: "C1", name: "geral" },
    ]);
  });

  it("ênfase sem pegar asterisco no meio de palavra", () => {
    expect(inline("isso é *importante* e a*b*c")).toEqual([
      { t: "text", v: "isso é " },
      { t: "bold", c: [{ t: "text", v: "importante" }] },
      { t: "text", v: " e a*b*c" },
    ]);
    expect(inline("_itálico_")).toEqual([{ t: "italic", c: [{ t: "text", v: "itálico" }] }]);
  });

  it("código, emoji e entidades", () => {
    expect(inline("use `a &lt; b` :tada: :nao_existe:")).toEqual([
      { t: "text", v: "use " },
      { t: "code", v: "a < b" },
      { t: "text", v: " " },
      { t: "emoji", v: "🎉", name: "tada" },
      { t: "text", v: " :nao_existe:" },
    ]);
  });

  it("blocos e citações", () => {
    const t = parse("antes\n```\nx = 1\n```\n&gt; citado");
    expect(t[0]).toEqual({ t: "text", v: "antes" });
    expect(t.find((x) => x.t === "pre")).toEqual({ t: "pre", v: "x = 1\n" });
    expect(t.find((x) => x.t === "quote")).toEqual({ t: "quote", c: [{ t: "text", v: "citado" }] });
  });

  it("especiais", () => {
    expect(inline("<!here> atenção")[0]).toEqual({ t: "special", v: "@here" });
  });
});
