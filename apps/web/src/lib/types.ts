import type { ItemPayload, ItemType } from "@paopass/core";

export const TYPE_LABEL: Record<ItemType, string> = {
  login: "Login",
  note: "Note",
  card: "Card",
  identity: "Identity",
  sshKey: "SSH key",
  wifi: "Wi-Fi",
  alias: "Alias",
  custom: "Other",
};

export const TYPE_ICON: Record<ItemType, string> = {
  login: "🔑",
  note: "📝",
  card: "💳",
  identity: "🪪",
  sshKey: "🖥️",
  wifi: "📶",
  alias: "✉️",
  custom: "📦",
};

export function subtitle(p: ItemPayload): string {
  switch (p.type) {
    case "login":
      return p.username || p.email || hostOf(p.urls?.[0]?.url) || "";
    case "card":
      return p.number ? `•••• ${p.number.slice(-4)}` : p.cardholder || "";
    case "identity":
      return p.fullName || [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email || "";
    case "wifi":
      return p.ssid || "";
    case "alias":
      return p.address;
    case "sshKey":
      return p.fingerprint || "";
    default:
      return (p.note ?? "").slice(0, 60);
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
      return { ...base, type } as ItemPayload;
  }
}
