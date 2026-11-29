import { describe, expect, it } from "vitest";
import type { CardItem, LoginItem } from "@paopass/core";
import { loginValues, rowText, totpCode } from "../lib/item-values.ts";

const login = (o: Partial<LoginItem>): LoginItem => ({ type: "login", title: "t", createdAt: 0, updatedAt: 0, ...o });

describe("fill values", () => {
  it("a broken TOTP setup (imported or written by another member) doesn't block the login fill", async () => {
    for (const bad of [
      "otpauth://totp/x?secret=!!!",
      "otpauth://hotp/x?secret=JBSWY3DP",
      "not base32 ?",
      "otpauth://totp/x?secret=JBSWY3DP&period=0",
    ]) {
      const p = login({ username: "u", password: "p", totp: bad });
      expect(await totpCode(p)).toBeUndefined();
      expect(await loginValues(p)).toEqual({ username: "u", "current-password": "p" });
    }
  });

  it("includes the current code when the setup is valid", async () => {
    const v = await loginValues(login({ email: "e@example.com", password: "p", totp: "JBSWY3DPEHPK3PXP" }));
    expect(v.username).toBe("e@example.com");
    expect(v["one-time-code"]).toMatch(/^\d{6}$/);
  });
});

describe("menu row text", () => {
  it("strips bidi overrides and controls so a shared item's title can't reorder the confirmation around it", () => {
    const rlo = String.fromCharCode(0x202e);
    const lri = String.fromCharCode(0x2066);
    const card: CardItem = { type: "card", title: `Visa${rlo}`, cardholder: `A${rlo}${lri}B\u0007`, createdAt: 0, updatedAt: 0 };
    expect(rowText(card)).toEqual({ title: "Visa", subtitle: "AB" });
    expect(rowText(login({ title: "x".repeat(500) })).title.length).toBeLessThanOrEqual(80);
  });
});
