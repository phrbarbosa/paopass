import type { ItemPayload, ItemType } from "@paopass/core";

export type Status =
  | { state: "setup" }
  | { state: "login"; baseUrl: string }
  | { state: "locked"; baseUrl: string; email: string }
  | { state: "unlocked"; baseUrl: string; email: string };

export interface ItemSummary {
  id: string;
  type: ItemType;
  title: string;
  subtitle: string;
  favorite: boolean;
  matches: boolean;
  hasTotp: boolean;
}

export interface PendingSave {
  url: string;
  username: string;
  password: string;
  /** Existing item that matches this site + username (update instead of create). */
  existingId?: string;
}

/** Popup → background. */
export type PopupRequest =
  | { t: "status" }
  | { t: "setServer"; url: string }
  | { t: "login"; email: string; password: string; secretKey: string; code?: string }
  | { t: "unlock"; password: string }
  | { t: "lock" }
  | { t: "logout" }
  | { t: "list"; tabUrl?: string; q?: string }
  | { t: "item"; id: string }
  | { t: "totp"; id: string }
  | { t: "fill"; id: string; tabId: number }
  | { t: "pendingSave"; tabId: number }
  | { t: "savePending"; tabId: number }
  | { t: "dismissPending"; tabId: number }
  | { t: "createLogin"; payload: ItemPayload }
  | { t: "createAlias"; tabUrl?: string };

/** Content script → background. */
export type ContentRequest = { t: "submitted"; url: string; username: string; password: string };

/** Background → content script. */
export type ContentCommand = { t: "fill"; expectedOrigin: string; username?: string; password?: string; totp?: string } | { t: "probe" };

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string };
