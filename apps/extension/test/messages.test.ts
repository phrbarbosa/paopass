import { describe, expect, it } from "vitest";
import {
  isContentCommand,
  isContentRequest,
  isInlineRequest,
  isOffscreenCommand,
  isPopupRequest,
  isTokenHandoff,
} from "../lib/messages.ts";
import { DEFAULT_SETTINGS, isSettingsPatch, parseSettings } from "../lib/settings.ts";
import { sanitizeInstanceName } from "../lib/instance.ts";

const TOKEN = "a".repeat(32);

describe("message guards", () => {
  it("accepts well-formed popup requests", () => {
    expect(isPopupRequest({ t: "status" })).toBe(true);
    expect(isPopupRequest({ t: "fill", id: "x", tabId: 3 })).toBe(true);
    expect(isPopupRequest({ t: "fill", id: "x", tabId: 3, confirm: true })).toBe(true);
    expect(isPopupRequest({ t: "login", email: "a@b.c", password: "p", secretKey: "k" })).toBe(true);
    expect(isPopupRequest({ t: "createLogin", draft: { title: "T", username: "u", url: "https://x" } })).toBe(true);
    expect(isPopupRequest({ t: "setSettings", patch: { autoLockMin: 5, theme: "ocean" } })).toBe(true);
    expect(isPopupRequest({ t: "codes" })).toBe(true);
    expect(isPopupRequest({ t: "codes", q: "git" })).toBe(true);
    expect(isPopupRequest({ t: "pinCode", id: "x", on: true })).toBe(true);
    expect(isPopupRequest({ t: "setSettings", patch: { startView: "codes" } })).toBe(true);
  });

  it("rejects malformed authenticator requests", () => {
    expect(isPopupRequest({ t: "pinCode", id: "x", on: "yes" })).toBe(false);
    expect(isPopupRequest({ t: "pinCode", id: "", on: true })).toBe(false);
    expect(isPopupRequest({ t: "codes", q: "x".repeat(300) })).toBe(false);
    expect(isPopupRequest({ t: "setSettings", patch: { startView: "detail" } })).toBe(false);
  });

  it("rejects unknown types, extra keys and wrong types", () => {
    expect(isPopupRequest({ t: "nope" })).toBe(false);
    expect(isPopupRequest({ t: "status", extra: 1 })).toBe(false);
    expect(isPopupRequest({ t: "fill", id: "x", tabId: "3" })).toBe(false);
    expect(isPopupRequest({ t: "fill", id: "x", tabId: -1 })).toBe(false);
    expect(isPopupRequest({ t: "fill", id: "", tabId: 1 })).toBe(false);
    expect(isPopupRequest({ t: "copy", text: "x".repeat(5000) })).toBe(false);
    expect(isPopupRequest({ t: "setSettings", patch: { autoLockMin: 7 } })).toBe(false);
    expect(isPopupRequest({ t: "setSettings", patch: { evil: true } })).toBe(false);
    expect(isPopupRequest({ t: "createLogin", draft: { title: "" } })).toBe(false);
    expect(isPopupRequest(null)).toBe(false);
    expect(isPopupRequest([{ t: "status" }])).toBe(false);
    expect(isPopupRequest("status")).toBe(false);
  });

  it("does not let inherited properties satisfy a guard", () => {
    const o = Object.create({ t: "status" }) as object;
    expect(isPopupRequest(o)).toBe(false);
    expect(isPopupRequest({ t: "toString" })).toBe(false);
    expect(isPopupRequest({ t: "__proto__" })).toBe(false);
  });

  it("checks the shared-vault owner messages and the origin-bound link confirmation", () => {
    expect(isPopupRequest({ t: "sharedVaults" })).toBe(true);
    expect(isPopupRequest({ t: "vaultOwner", vaultId: "v1" })).toBe(true);
    expect(isPopupRequest({ t: "vaultOwner", vaultId: "" })).toBe(false);
    expect(isPopupRequest({ t: "vaultOwner" })).toBe(false);
    const fp = "12345 67890 12345 67890 12345 67890 12345 67890";
    expect(isPopupRequest({ t: "confirmOwner", vaultId: "v1", fingerprint: fp })).toBe(true);
    expect(isPopupRequest({ t: "confirmOwner", vaultId: "v1" })).toBe(false);
    expect(isPopupRequest({ t: "confirmOwner", vaultId: "v1", fingerprint: "" })).toBe(false);
    expect(isPopupRequest({ t: "confirmOwner", vaultId: "v1", fingerprint: 42 })).toBe(false);
    expect(isPopupRequest({ t: "confirmOwner", vaultId: "v1", fingerprint: fp, extra: 1 })).toBe(false);
    // "Use here": the confirmation names the origin it was given for, not just "yes".
    expect(isPopupRequest({ t: "linkSite", id: "x", tabId: 1 })).toBe(true);
    expect(isPopupRequest({ t: "linkSite", id: "x", tabId: 1, confirm: "https://bank.test" })).toBe(true);
    expect(isPopupRequest({ t: "linkSite", id: "x", tabId: 1, confirm: true })).toBe(false);
    expect(isPopupRequest({ t: "linkSite", id: "x", tabId: 1, confirm: "" })).toBe(false);
    // A refused save can go to the personal vault; the account's own number takes no argument.
    expect(isPopupRequest({ t: "savePendingPersonal", tabId: 1 })).toBe(true);
    expect(isPopupRequest({ t: "savePendingPersonal", tabId: 1, vaultId: "v1" })).toBe(false);
    expect(isPopupRequest({ t: "mySafetyNumber" })).toBe(true);
    expect(isPopupRequest({ t: "mySafetyNumber", userId: "u" })).toBe(false);
    expect(isInlineRequest({ t: "inline.save", token: TOKEN, action: "personal" })).toBe(true);
    // The page can't ask for it: a content script has no save API at all.
    expect(isContentRequest({ t: "savePendingPersonal", tabId: 1 })).toBe(false);
  });

  it("keeps the content-script API small (no URL from the page)", () => {
    expect(isContentRequest({ t: "submitted", username: "u", password: "p" })).toBe(true);
    expect(isContentRequest({ t: "submitted", url: "https://x", username: "u", password: "p" })).toBe(false);
    expect(isContentRequest({ t: "inline.open", kind: "login", email: false })).toBe(true);
    expect(isContentRequest({ t: "inline.open", kind: "save", email: false })).toBe(true);
    expect(isContentRequest({ t: "inline.open", kind: "admin", email: false })).toBe(false);
    // Popup-only requests are not content requests.
    expect(isContentRequest({ t: "item", id: "x" })).toBe(false);
    expect(isContentRequest({ t: "fill", id: "x", tabId: 1 })).toBe(false);
  });

  it("requires a token on every inline request", () => {
    expect(isInlineRequest({ t: "inline.hello", token: TOKEN })).toBe(true);
    expect(isInlineRequest({ t: "inline.hello" })).toBe(false);
    expect(isInlineRequest({ t: "inline.hello", token: "short" })).toBe(false);
    expect(isInlineRequest({ t: "inline.fill", token: TOKEN, id: "i" })).toBe(true);
    expect(isInlineRequest({ t: "inline.save", token: TOKEN, action: "delete" })).toBe(false);
    expect(isInlineRequest({ t: "inline.fillPassword", token: TOKEN, password: "short" })).toBe(false);
  });

  it("validates commands to content scripts", () => {
    expect(isContentCommand({ t: "fill", expectedOrigin: "https://x", mode: "login", values: { username: "u" } })).toBe(true);
    expect(isContentCommand({ t: "fill", expectedOrigin: "https://x", mode: "login", values: { innerHTML: "u" } })).toBe(false);
    expect(isContentCommand({ t: "fill", expectedOrigin: "https://x", mode: "login", values: { username: 1 } })).toBe(false);
    expect(isContentCommand({ t: "fill", mode: "login", values: {} })).toBe(false);
    expect(isContentCommand({ t: "offerSave" })).toBe(true);
  });

  it("validates offscreen commands and the token handoff", () => {
    expect(isOffscreenCommand({ target: "offscreen", t: "clip.write", text: "s" })).toBe(true);
    expect(isOffscreenCommand({ target: "offscreen", t: "clip.clear", hash: "h", check: false })).toBe(true);
    expect(isOffscreenCommand({ t: "clip.write", text: "s" })).toBe(false);
    expect(isTokenHandoff({ paopass: "token", token: TOKEN })).toBe(true);
    expect(isTokenHandoff({ paopass: "token", token: TOKEN, port: 1 })).toBe(false);
  });
});

describe("settings", () => {
  it("drops invalid stored values", () => {
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ autoLockMin: 3, theme: "nope", mode: "dark" })).toEqual({ ...DEFAULT_SETTINGS, mode: "dark" });
    expect(parseSettings({ autoLockMin: 0 }).autoLockMin).toBe(0);
    expect(parseSettings({ startView: "codes" }).startView).toBe("codes");
    expect(parseSettings({ startView: "nope" }).startView).toBe("list");
  });
  it("validates patches", () => {
    expect(isSettingsPatch({})).toBe(true);
    expect(isSettingsPatch({ lang: "pt-BR", lockOnSystemLock: false })).toBe(true);
    expect(isSettingsPatch({ lang: "fr" })).toBe(false);
  });
});

describe("instance name", () => {
  it("is plain, short text without control or bidi characters", () => {
    expect(sanitizeInstanceName("  Família   Silva ")).toBe("Família Silva");
    expect(sanitizeInstanceName(`pass.example.com${String.fromCharCode(0x202e)}moc.live`)).toBe("pass.example.commoc.live");
    expect(sanitizeInstanceName("a\u0000b\nc")).toBe("abc");
    expect(sanitizeInstanceName("x".repeat(100))).toHaveLength(60);
    expect(sanitizeInstanceName(42)).toBeUndefined();
    expect(sanitizeInstanceName(String.fromCharCode(0x200b))).toBeUndefined();
  });
});
