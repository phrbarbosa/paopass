import { describe, expect, it } from "vitest";
import { pt } from "./locales/pt.ts";
import { isDefaultPersonal } from "./vault-name.ts";

describe("default personal vault name", () => {
  it("is recognised only for the personal vault that kept the default name", () => {
    expect(isDefaultPersonal({ kind: "personal", name: "Personal" })).toBe(true);
    expect(isDefaultPersonal({ kind: "personal", name: "Meu cofre" })).toBe(false);
    expect(isDefaultPersonal({ kind: "shared", name: "Personal" })).toBe(false);
  });
  it("has a Portuguese translation", () => {
    expect(pt["Personal"]).toBe("Pessoal");
  });
});
