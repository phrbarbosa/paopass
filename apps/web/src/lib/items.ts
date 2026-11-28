import type { ItemPayload, ItemType } from "@paopass/core";
import type { IconName } from "@paopass/ui";
import { t } from "./i18n.svelte.ts";

export const TYPE_ICON: Record<ItemType, IconName> = {
  login: "key",
  note: "note",
  card: "card",
  identity: "identity",
  sshKey: "terminal",
  wifi: "wifi",
  alias: "at",
  custom: "package",
};

export const typeLabel = (type: ItemType): string =>
  ({
    login: t("Login"),
    note: t("Secure note"),
    card: t("Card"),
    identity: t("Identity"),
    sshKey: t("SSH key"),
    wifi: t("Wi-Fi"),
    alias: t("E-mail alias"),
    custom: t("Other"),
  })[type];

/** Types a person can create (alias items come from the alias screen / imports). */
export const CREATABLE: ItemType[] = ["login", "note", "card", "identity", "wifi", "sshKey", "custom"];

export function subtitle(p: ItemPayload): string {
  switch (p.type) {
    case "login":
      return p.username || p.email || hostOf(p.urls?.[0]?.url) || "";
    case "card":
      return p.number ? `•••• ${p.number.replace(/\s/g, "").slice(-4)}` : p.cardholder || "";
    case "identity":
      return p.fullName || [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email || "";
    case "wifi":
      return p.ssid || "";
    case "alias":
      return p.address;
    case "sshKey":
      return p.fingerprint || "";
    default:
      return (p.note ?? "").split("\n")[0]!.slice(0, 80);
  }
}

export function hostOf(u: string | undefined): string | undefined {
  if (!u) return undefined;
  try {
    return new URL(u.includes("://") ? u : `https://${u}`).hostname;
  } catch {
    return undefined;
  }
}

/** Only http(s) links are ever rendered as clickable. */
export function safeHref(u: string): string {
  const withScheme = u.includes("://") ? u : `https://${u}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

export function blank(type: ItemType): ItemPayload {
  const now = Date.now();
  const base = { title: "", createdAt: now, updatedAt: now };
  switch (type) {
    case "login":
      return { ...base, type, urls: [{ url: "" }] };
    case "alias":
      return { ...base, type, address: "" };
    default:
      return { ...base, type };
  }
}

export const fmtSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
