import { describe, expect, it } from "vitest";
import { DICTS, detectLang, errorText, setLang, t } from "../lib/i18n.ts";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n", () => {
  it("every language has every key with the same placeholders", () => {
    const en = DICTS.en;
    for (const [lang, dict] of Object.entries(DICTS)) {
      expect(Object.keys(dict).sort(), lang).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        expect(dict[k].trim(), `${lang}:${k}`).not.toBe("");
        expect(placeholders(dict[k]), `${lang}:${k}`).toEqual(placeholders(en[k]));
      }
    }
  });

  it("detects the language", () => {
    expect(detectLang("pt-BR")).toBe("pt-BR");
    expect(detectLang("pt-PT")).toBe("pt-BR");
    expect(detectLang("en-US")).toBe("en");
    expect(detectLang("fr")).toBe("en");
    expect(detectLang(undefined)).toBe("en");
  });

  it("interpolates and honours the override", () => {
    setLang("pt-BR");
    expect(t("pending.new", { host: "x.com" })).toBe("Salvar o login de x.com?");
    setLang("en");
    expect(t("copied", { s: 30 })).toContain("30 s");
    expect(errorText(new Error("err.locked"))).toBe("PaoPass is locked.");
    expect(errorText(new Error("server said no"))).toBe("server said no");
  });
});
