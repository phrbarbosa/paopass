import { describe, expect, it } from "vitest";
import { authenticatorEntries, matchesAuthenticator } from "../src/items/authenticator.ts";
import { sanitizePayload } from "../src/items/sanitize.ts";
import type { ItemPayload } from "../src/items/model.ts";

// Public example key from authenticator docs, for a test item only.
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret
const SECRET = "JBSWY3DPEHPK3PXP";
const item = (id: string, payload: Partial<ItemPayload> & { type: ItemPayload["type"] }, trashed = false) => ({
  id,
  vaultId: "v1",
  trashed,
  payload: { title: id, createdAt: 1, updatedAt: 1, ...payload } as ItemPayload,
});

describe("authenticatorEntries", () => {
  it("lists a login's code and custom TOTP fields, skipping trash and empty setups", () => {
    const rows = authenticatorEntries([
      item("Bank", { type: "login", username: "ana", totp: SECRET }),
      item("Old", { type: "login", totp: SECRET }, true),
      item("NoCode", { type: "login", totp: "  " }),
      item("Server", {
        type: "note",
        fields: [
          { name: "root 2FA", kind: "totp", value: SECRET },
          { name: "pin", kind: "hidden", value: "1" },
        ],
      }),
    ]);
    expect(rows.map((r) => [r.itemId, r.key, r.subtitle])).toEqual([
      ["Bank", "totp", "ana"],
      ["Server", "field:0", "root 2FA"],
    ]);
  });

  it("puts favorites first, then sorts by title", () => {
    const rows = authenticatorEntries([
      item("b", { type: "login", totp: SECRET }),
      item("z", { type: "login", totp: SECRET, totpFavorite: true }),
      item("a", { type: "login", totp: SECRET }),
    ]);
    expect(rows.map((r) => r.itemId)).toEqual(["z", "a", "b"]);
    expect(rows[0]!.favorite).toBe(true);
  });

  it("the item favorite and the code favorite are independent", () => {
    const [r] = authenticatorEntries([item("x", { type: "login", totp: SECRET, favorite: true })]);
    expect(r!.favorite).toBe(false);
  });

  it("search matches title and subtitle, never the secret", () => {
    const [r] = authenticatorEntries([item("GitHub", { type: "login", username: "dev", totp: SECRET })]);
    expect(matchesAuthenticator(r!, "git")).toBe(true);
    expect(matchesAuthenticator(r!, "DEV")).toBe(true);
    expect(matchesAuthenticator(r!, SECRET.slice(0, 6))).toBe(false);
    expect(matchesAuthenticator(r!, "")).toBe(true);
  });
});

describe("sanitizePayload › totpFavorite", () => {
  it("keeps a boolean and drops anything else", () => {
    expect(sanitizePayload({ type: "login", title: "a", totpFavorite: true }).totpFavorite).toBe(true);
    expect("totpFavorite" in sanitizePayload({ type: "login", title: "a", totpFavorite: "yes" })).toBe(false);
  });
});
