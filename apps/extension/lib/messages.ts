/**
 * Message protocol. Four kinds of contexts talk to the background service worker:
 *
 *   popup    (extension page popup.html)        → privileged API (`PopupRequest`)
 *   inline   (extension page inline.html, inside a web page iframe) → `InlineRequest`, bound
 *            to one inline session token that the background handed to the content script
 *   content  (content script in a web page frame, untrusted page context) → `ContentRequest`
 *   offscreen (Chrome offscreen document)        ← `OffscreenCommand` only
 *
 * The background classifies the sender from browser-provided fields (`sender.id`,
 * `sender.url`, `sender.tab`, `sender.frameId`), never from the message, and validates every
 * message with the guards below before handling it.
 */
import type { ItemType, UrlMatch } from "@paopass/core";
import { arr, bool, dict, int, lit, opt, shape, str, union } from "./guard.ts";
import { FIELD_KEYS, MENU_KINDS, type FieldKey, type MenuKind } from "./fields.ts";
import type { ConfirmReason, LinkAsk } from "./policy.ts";
import { isSettingsPatch, type Settings } from "./settings.ts";

/** `outdated`: this extension is older than the server's oldest supported client (minClient). */
export type Status =
  | { state: "setup" }
  | { state: "login"; baseUrl: string; instanceName?: string; outdated?: true }
  /** `pin`: PIN unlock is set up on this device (it still needs the server). */
  | { state: "locked"; baseUrl: string; email: string; instanceName?: string; outdated?: true; pin?: true }
  | { state: "unlocked"; baseUrl: string; email: string; instanceName?: string; outdated?: true };

export type LoginResult =
  | { done: true; status: Status }
  | { done: false; twoFactor: true; invalid: boolean }
  /** The server asks for a bot check: the popup shows `origin` (already vetted) and sends the token back. */
  | { done: false; challenge: { origin: string; action: string } };

/** Answer of `unlockPin`: unlocked, a wrong PIN (attempts left), or the master password from now on (why, as an i18n key). */
/** Last successful sync with the vault (ms, 0 = not yet) and the last error code, if any. */
export type SyncState = { at: number; error?: string };
export type PinResult = { done: true; status: Status } | { done: false; attemptsLeft: number } | { done: false; fallback: string };

export interface ItemSummary {
  id: string;
  type: ItemType;
  title: string;
  subtitle: string;
  favorite: boolean;
  matches: boolean;
  /** Not for this page, but its title or website looks related (a suggestion to link it). */
  related: boolean;
  /** Name of the shared vault the item is in (undefined for the personal vault). */
  sharedVault?: string;
  hasTotp: boolean;
}

/**
 * A row of the authenticator view (`codes`): the current code, never the secret it comes from.
 * `key` tells the codes of one item apart (core `authenticatorEntries`).
 */
export interface CodeEntry {
  id: string;
  key: string;
  title: string;
  subtitle: string;
  /** Empty when the setup is invalid. */
  code: string;
  remaining: number;
  period: number;
  favorite: boolean;
  /** The person may pin or unpin it (not a read-only or unverified shared vault). */
  canPin: boolean;
}

/**
 * Answer of `linkSite`: linked, or a confirmation to show first (always, unless the login already
 * matches). `origin` is the page it was asked for: the popup sends it back as `confirm`, and the
 * background links nothing if the tab has moved to another origin in between.
 */
export type LinkResult = { linked: true } | { confirm: LinkAsk };

/** A shared vault someone else owns (lib/shared-vaults.ts). */
export type { SharedVault } from "./shared-vaults.ts";

/** Owner of a shared vault, with the safety number recomputed on this device. */
export interface VaultOwner {
  email: string;
  fingerprint: string;
  verified: boolean;
}

export interface PendingSave {
  url: string;
  username: string;
  password: string;
  /** Existing item that matches this site + username (update instead of create). */
  existingId?: string;
  /** Name of the shared vault that item is in: the prompt says where the password goes. */
  vault?: string;
  /**
   * Saving it was refused because that shared vault's owner isn't verified on this device: the
   * person can save it in the personal vault instead, and it is saved by itself once they confirm.
   */
  refused?: true;
}

export interface ConfirmInfo {
  reason: ConfirmReason;
  frameHost: string;
  topHost: string;
}

/** `true` when filled; otherwise the user must confirm (cross-site frame, plain http). */
export type FillResult = true | { confirm: ConfirmInfo };

/** A login as the popup edits it; the background turns it into an item payload. */
export interface LoginDraft {
  title: string;
  username?: string;
  password?: string;
  url?: string;
  /** Where `url` applies (core/items/match.ts); "domain" (the default) covers every subdomain. */
  match?: UrlMatch;
  totp?: string;
  note?: string;
}

const isDraft = shape({
  title: str(200, 1),
  username: opt(str(512)),
  password: opt(str(1024)),
  url: opt(str(2048)),
  match: opt((v) => v === "domain" || v === "host" || v === "startsWith" || v === "exact" || v === "never"),
  totp: opt(str(1024)),
  note: opt(str(10_000)),
});

const id = str(64, 1);
const tabId = int(0);
const tabUrl = opt(str(8192));

/** Popup → background. */
export type PopupRequest =
  | { t: "status" }
  | { t: "setServer"; url: string }
  | { t: "login"; email: string; password: string; secretKey: string; code?: string; challenge?: string }
  | { t: "unlock"; password: string }
  | { t: "unlockPin"; pin: string }
  | { t: "pinState" }
  | { t: "sync"; wait?: boolean }
  | { t: "pinEnable"; password: string; pin: string }
  | { t: "pinDisable" }
  | { t: "lock" }
  | { t: "logout" }
  | { t: "list"; tabUrl?: string; q?: string }
  | { t: "item"; id: string }
  | { t: "totp"; id: string }
  /** Every one-time code in the vault, with its current value (the authenticator view). */
  | { t: "codes"; q?: string }
  /** Pin an item's codes to the top of the authenticator view (synced, inside the item). */
  | { t: "pinCode"; id: string; on: boolean }
  | { t: "fill"; id: string; tabId: number; confirm?: boolean }
  | { t: "pendingSave"; tabId: number }
  | { t: "savePending"; tabId: number }
  /** A new login in the personal vault, for a save a shared vault refused (`PendingSave.refused`). */
  | { t: "savePendingPersonal"; tabId: number }
  | { t: "dismissPending"; tabId: number }
  | { t: "neverPending"; tabId: number }
  | { t: "createLogin"; draft: LoginDraft }
  | { t: "updateLogin"; id: string; draft: LoginDraft }
  /** `confirm`: the origin from the `LinkResult` confirmation the person accepted. */
  | { t: "linkSite"; id: string; tabId: number; confirm?: string }
  | { t: "sharedVaults" }
  /** This account's own safety number (what others compare with when they share with it). */
  | { t: "mySafetyNumber" }
  | { t: "vaultOwner"; vaultId: string }
  | { t: "confirmOwner"; vaultId: string; fingerprint: string }
  | { t: "createAlias"; tabUrl?: string }
  | { t: "copy"; text: string }
  | { t: "settings" }
  | { t: "setSettings"; patch: Partial<Settings> };

export const isPopupRequest = union<PopupRequest>({
  status: shape({ t: lit("status") }),
  setServer: shape({ t: lit("setServer"), url: str(2048, 1) }),
  login: shape({
    t: lit("login"),
    email: str(320, 1),
    password: str(1024, 1),
    secretKey: str(128, 1),
    code: opt(str(64)),
    /** Turnstile token from the bot-check frame (lib/challenge.ts). */
    challenge: opt(str(2048, 1)),
  }),
  unlock: shape({ t: lit("unlock"), password: str(1024, 1) }),
  unlockPin: shape({ t: lit("unlockPin"), pin: str(6, 6) }),
  pinState: shape({ t: lit("pinState") }),
  sync: shape({ t: lit("sync"), wait: opt(bool) }),
  pinEnable: shape({ t: lit("pinEnable"), password: str(1024, 1), pin: str(6, 6) }),
  pinDisable: shape({ t: lit("pinDisable") }),
  lock: shape({ t: lit("lock") }),
  logout: shape({ t: lit("logout") }),
  list: shape({ t: lit("list"), tabUrl, q: opt(str(256)) }),
  item: shape({ t: lit("item"), id }),
  totp: shape({ t: lit("totp"), id }),
  codes: shape({ t: lit("codes"), q: opt(str(256)) }),
  pinCode: shape({ t: lit("pinCode"), id, on: bool }),
  fill: shape({ t: lit("fill"), id, tabId, confirm: opt(bool) }),
  pendingSave: shape({ t: lit("pendingSave"), tabId }),
  savePending: shape({ t: lit("savePending"), tabId }),
  savePendingPersonal: shape({ t: lit("savePendingPersonal"), tabId }),
  dismissPending: shape({ t: lit("dismissPending"), tabId }),
  neverPending: shape({ t: lit("neverPending"), tabId }),
  createLogin: shape({ t: lit("createLogin"), draft: isDraft }),
  updateLogin: shape({ t: lit("updateLogin"), id, draft: isDraft }),
  linkSite: shape({ t: lit("linkSite"), id, tabId, confirm: opt(str(2048, 1)) }),
  sharedVaults: shape({ t: lit("sharedVaults") }),
  mySafetyNumber: shape({ t: lit("mySafetyNumber") }),
  vaultOwner: shape({ t: lit("vaultOwner"), vaultId: id }),
  confirmOwner: shape({ t: lit("confirmOwner"), vaultId: id, fingerprint: str(128, 1) }),
  createAlias: shape({ t: lit("createAlias"), tabUrl }),
  copy: shape({ t: lit("copy"), text: str(4096, 1) }),
  settings: shape({ t: lit("settings") }),
  setSettings: shape({ t: lit("setSettings"), patch: isSettingsPatch }),
});

/** Content script → background. The page URL always comes from `sender.url`. */
export type ContentRequest =
  | { t: "submitted"; username: string; password: string }
  /**
   * `fields`: for card / identity menus, the keys of the visible fields near the focused one
   * (lib/forms.ts `planByKey`). The menu lists them and the fill sends no other values.
   */
  | { t: "inline.open"; kind: InlineKind; email: boolean; fields?: FieldKey[] }
  | { t: "inline.closed"; token: string }
  | { t: "pendingPrompt" };

const token = str(64, 16);

export const isContentRequest = union<ContentRequest>({
  submitted: shape({ t: lit("submitted"), username: str(1024), password: str(1024, 1) }),
  "inline.open": shape({
    t: lit("inline.open"),
    kind: lit(...MENU_KINDS, "save"),
    email: bool,
    fields: opt(arr(lit(...FIELD_KEYS), FIELD_KEYS.length)),
  }),
  "inline.closed": shape({ t: lit("inline.closed"), token }),
  pendingPrompt: shape({ t: lit("pendingPrompt") }),
});

/** What the inline frame shows. */
export type InlineKind = MenuKind | "save";

export interface InlineItem {
  id: string;
  type: ItemType;
  title: string;
  subtitle: string;
  /** Card / identity: the keys this item would fill in the form (shown as "Fills: …"). */
  fills?: FieldKey[];
}

export type InlineState =
  | { kind: InlineKind; host: string; locked: true }
  | {
      kind: InlineKind;
      host: string;
      locked: false;
      items: InlineItem[];
      /** E-mail field: offer "Create alias". */
      email: boolean;
      save?: { host: string; username: string; update: boolean; vault?: string; refused?: true };
    };

/** "personal": a login in the personal vault instead (after a refused save). */
export type SaveAction = "save" | "never" | "dismiss" | "personal";

/** Inline frame (inline.html) → background. Every request carries its session token. */
export type InlineRequest =
  | { t: "inline.hello"; token: string }
  | { t: "inline.fill"; token: string; id: string; confirm?: boolean }
  | { t: "inline.fillPassword"; token: string; password: string }
  | { t: "inline.alias"; token: string }
  | { t: "inline.save"; token: string; action: SaveAction }
  | { t: "inline.unlock"; token: string }
  | { t: "inline.resize"; token: string; height: number }
  | { t: "inline.close"; token: string };

export const isInlineRequest = union<InlineRequest>({
  "inline.hello": shape({ t: lit("inline.hello"), token }),
  "inline.fill": shape({ t: lit("inline.fill"), token, id, confirm: opt(bool) }),
  "inline.fillPassword": shape({ t: lit("inline.fillPassword"), token, password: str(256, 8) }),
  "inline.alias": shape({ t: lit("inline.alias"), token }),
  "inline.save": shape({ t: lit("inline.save"), token, action: lit("save", "never", "dismiss", "personal") }),
  "inline.unlock": shape({ t: lit("inline.unlock"), token }),
  "inline.resize": shape({ t: lit("inline.resize"), token, height: int(0, 2000) }),
  "inline.close": shape({ t: lit("inline.close"), token }),
});

/** Inline result of a fill: done, or the user must confirm first. */
export type InlineFillResult = { filled: true } | { filled: false; confirm: ConfirmInfo };

export type FillValues = Partial<Record<FieldKey, string>>;

/** Content script's answer to `probe`. */
export interface ProbeResult {
  hasLogin: boolean;
  /** The frame's focused element is a login / one-time-code field. */
  focused: boolean;
}

/** Background → content script (sent to one frame with `frameId`). */
export type ContentCommand =
  | { t: "probe" }
  | {
      t: "fill";
      /** The content script refuses the command if its own origin differs. */
      expectedOrigin: string;
      mode: MenuKind;
      values: FillValues;
      /** Fill the form of the field that opened this inline session. */
      token?: string;
    }
  | { t: "inline.close"; token: string }
  | { t: "inline.resize"; token: string; height: number }
  | { t: "offerSave" };

export const isContentCommand = union<ContentCommand>({
  probe: shape({ t: lit("probe") }),
  fill: shape({
    t: lit("fill"),
    expectedOrigin: str(2048, 1),
    mode: lit(...MENU_KINDS),
    values: dict(FIELD_KEYS, str(10_000)),
    token: opt(token),
  }),
  "inline.close": shape({ t: lit("inline.close"), token }),
  "inline.resize": shape({ t: lit("inline.resize"), token, height: int(0, 2000) }),
  offerSave: shape({ t: lit("offerSave") }),
});

/** Background → offscreen document (Chrome) / clipboard helper. */
export type OffscreenCommand =
  { target: "offscreen"; t: "clip.write"; text: string } | { target: "offscreen"; t: "clip.clear"; hash: string; check: boolean };

const isClipWrite = shape({ target: lit("offscreen"), t: lit("clip.write"), text: str(4096, 1) });
const isClipClear = shape({ target: lit("offscreen"), t: lit("clip.clear"), hash: str(128, 1), check: bool });
export const isOffscreenCommand = (v: unknown): v is OffscreenCommand => isClipWrite(v) || isClipClear(v);

/** The inline frame receives its session token from the content script via postMessage. */
export const isTokenHandoff = shape({ paopass: lit("token"), token });

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string };
