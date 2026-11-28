import { describe, expect, it } from "vitest";
import { cardExpiry, fieldKey, isEmailField, menuKind, type FieldInfo } from "../lib/fields.ts";

const f = (o: Partial<FieldInfo>): FieldInfo => ({ type: "text", autocomplete: "", name: "", id: "", placeholder: "", label: "", ...o });

describe("field classification", () => {
  it("prefers autocomplete tokens", () => {
    expect(fieldKey(f({ autocomplete: "username" }))).toBe("username");
    expect(fieldKey(f({ type: "password", autocomplete: "new-password" }))).toBe("new-password");
    expect(fieldKey(f({ autocomplete: "section-pay billing cc-number" }))).toBe("cc-number");
    expect(fieldKey(f({ autocomplete: "shipping postal-code" }))).toBe("postal-code");
    expect(fieldKey(f({ autocomplete: "one-time-code", name: "user" }))).toBe("one-time-code");
    expect(fieldKey(f({ autocomplete: "country" }))).toBe("country-name");
  });

  it("falls back to name/id/label hints (English and Portuguese)", () => {
    expect(fieldKey(f({ type: "password", name: "pw" }))).toBe("current-password");
    expect(fieldKey(f({ type: "password", name: "confirm_password" }))).toBe("new-password");
    expect(fieldKey(f({ name: "login" }))).toBe("username");
    expect(fieldKey(f({ type: "email" }))).toBe("email");
    expect(fieldKey(f({ name: "otp" }))).toBe("one-time-code");
    expect(fieldKey(f({ label: "Código de verificação" }))).toBe("one-time-code");
    expect(fieldKey(f({ name: "cardnumber" }))).toBe("cc-number");
    expect(fieldKey(f({ label: "Código de segurança" }))).toBe("cc-csc");
    expect(fieldKey(f({ name: "cvc" }))).toBe("cc-csc");
    expect(fieldKey(f({ name: "cep" }))).toBe("postal-code");
    expect(fieldKey(f({ name: "q", placeholder: "Search" }))).toBeUndefined();
  });

  it("ignores non-text controls", () => {
    expect(fieldKey(f({ type: "hidden", autocomplete: "username" }))).toBeUndefined();
    expect(fieldKey(f({ type: "checkbox", name: "remember-login" }))).toBeUndefined();
  });

  it("picks the inline menu", () => {
    expect(menuKind(f({ type: "password" }), 1, false)).toBe("login");
    expect(menuKind(f({ autocomplete: "username" }), 1, false)).toBe("login");
    expect(menuKind(f({ type: "password" }), 2, false)).toBe("signup");
    expect(menuKind(f({ type: "password", autocomplete: "new-password" }), 1, true)).toBe("signup");
    expect(menuKind(f({ type: "email" }), 2, true)).toBe("signup");
    expect(menuKind(f({ autocomplete: "one-time-code" }), 0, false)).toBe("otp");
    expect(menuKind(f({ autocomplete: "cc-exp" }), 0, false)).toBe("card");
    expect(menuKind(f({ autocomplete: "address-line1" }), 0, false)).toBe("identity");
    expect(menuKind(f({ name: "q" }), 0, false)).toBeUndefined();
  });

  it("knows e-mail fields", () => {
    expect(isEmailField(f({ type: "email" }))).toBe(true);
    expect(isEmailField(f({ autocomplete: "email" }))).toBe(true);
    expect(isEmailField(f({ name: "user_email" }))).toBe(true);
    expect(isEmailField(f({ name: "username" }))).toBe(false);
  });

  it("normalises card expiry", () => {
    expect(cardExpiry("3", "29")).toEqual({ mm: "03", yy: "29", yyyy: "2029" });
    expect(cardExpiry("12", "2031")).toEqual({ mm: "12", yy: "31", yyyy: "2031" });
    expect(cardExpiry("13", "2031")).toBeUndefined();
    expect(cardExpiry(undefined, "2031")).toBeUndefined();
    expect(cardExpiry("1", "31x")).toBeUndefined();
  });
});
