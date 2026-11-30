import { describe, expect, it } from "vitest";
import { DICTS, detectLang, errorText, setLang, t } from "../lib/i18n.ts";
// The web vault's strings: where both show the same check, the extension says the same thing.
import { en as webEn } from "../../web/src/lib/locales/en.ts";
import { pt as webPt } from "../../web/src/lib/locales/pt.ts";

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

describe("shared-vault owner and link wording", () => {
  it("err.vaultUnverified names the button shown next to it, not the web vault", () => {
    for (const lang of ["en", "pt-BR"] as const) {
      setLang(lang);
      expect(t("err.vaultUnverified"), lang).toContain(`“${t("shared.open")}”`);
      expect(t("err.vaultUnverified"), lang).not.toMatch(/web vault|cofre web/i);
    }
    setLang("en");
    expect(t("err.vaultUnverified")).toContain("“Verify shared vaults”");
  });

  it("the owner check attests the same thing as the web vault's", () => {
    expect(DICTS.en["owner.match"]).toBe(webEn["share.compared"]);
    expect(DICTS["pt-BR"]["owner.match"]).toBe(webPt["share.compared"]);
    // English source strings are their own keys in the web vault.
    expect(DICTS.en["owner.noMatch"]).toBe("They don't match");
    expect(webPt["They don't match"]).toBeDefined();
    expect(DICTS["pt-BR"]["owner.noMatch"]).toBe(webPt["They don't match"]);
    expect(DICTS.en["owner.mismatch"]).toBe(webEn["owner.mismatch"]);
    expect(DICTS["pt-BR"]["owner.mismatch"]).toBe(webPt["owner.mismatch"]);
    setLang("en");
    expect(t("owner.mismatch", { email: "ana@example.com" })).toBe(
      "Don't save anything in this vault. Tell ana@example.com and whoever runs your server: the server may have been changed.",
    );
  });

  it("asks for the owner's number where it's shown on their own device, extension first", () => {
    setLang("en");
    expect(t("shared.how", { email: "ana@example.com" })).toBe(
      "Ask ana@example.com to read you their safety number, in person or on a call: in their PaoPass extension (Settings → Your safety number), or in their web vault (Settings → Account) if they don't use the extension. Compare it with this one:",
    );
    for (const [lang, web] of [
      ["en", { Settings: "Settings", Account: "Account" }],
      ["pt-BR", webPt],
    ] as const) {
      setLang(lang);
      const how = t("shared.how");
      // The extension's own labels, and the web vault's.
      expect(how, lang).toContain(`(${t("settings")} → ${t("settings.safetyNumber")})`);
      expect(how, lang).toContain(`(${web["Settings"]} → ${web["Account"]})`);
      expect(how.indexOf(t("settings.safetyNumber")), lang).toBeLessThan(how.indexOf(web["Account"]!));
    }
    setLang("en");
    expect(DICTS.en["settings.safetyNumber"]).toBe("Your safety number");
    expect(DICTS["pt-BR"]["settings.safetyNumber"]).toBe("Seu número de segurança");
    // Same explanation as next to the web vault's number.
    expect(DICTS.en["settings.safetyExplain"]).toBe(webEn["fingerprint.explain"]);
    expect(DICTS["pt-BR"]["settings.safetyExplain"]).toBe(webPt["fingerprint.explain"]);
  });

  it("a read-only member is not told they can save once verified", () => {
    expect(DICTS.en["shared.doneRead"]).toBe("Verified.");
    expect(DICTS["pt-BR"]["shared.doneRead"]).toBe("Verificado.");
    expect(DICTS.en["shared.doneRead"]).toBe(webEn["owner.verifiedRead"]);
    expect(DICTS["pt-BR"]["shared.doneRead"]).toBe(webPt["owner.verifiedRead"]);
    expect(DICTS.en["shared.done"]).toBe("Verified. You can save in this vault now.");
  });

  it("signing out warns that owner confirmations are forgotten", () => {
    expect(DICTS.en.logoutConfirm).toBe("Click again to sign out (you'll compare shared-vault safety numbers again)");
    expect(DICTS["pt-BR"].logoutConfirm).toBe(
      "Clique de novo para sair (você vai comparar de novo os números de segurança dos cofres compartilhados)",
    );
  });

  it("asks before linking a login that has no website yet", () => {
    setLang("en");
    expect(t("site.askNoSite", { page: "intranet.acme.example", title: "Acme intranet" })).toBe(
      "This login has no website yet. Is intranet.acme.example the real site for “Acme intranet”? Fake sites copy the names of real ones.",
    );
    // The exact host is what gets linked; its domain is context only.
    expect(t("site.askDomain", { page: "promo.bank.example", domain: "bank.example" })).toBe(
      "promo.bank.example is an address under bank.example; only promo.bank.example will be linked.",
    );
    expect(t("site.askYes", { page: "promo.bank.example" })).toBe("Yes, promo.bank.example is genuine");
  });

  it("names the recovery path after a wrong master password, in the web vault's own words", () => {
    setLang("en");
    expect(t("forgot.hint")).toBe("Forgot it? Open the web vault and choose “Forgot your master password?” with your Recovery Kit.");
    setLang("pt-BR");
    expect(t("forgot.hint")).toContain(`“${webPt["Forgot your master password?"]}”`);
    expect(t("forgot.hint")).toContain(webPt["Recovery Kit"]!);
    setLang("en");
  });
});
