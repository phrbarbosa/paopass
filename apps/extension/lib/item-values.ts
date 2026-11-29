/**
 * What the background derives from an item for a fill or for a menu row. Items may come from a
 * shared vault (another member wrote them) or from an import, so nothing here may throw on odd
 * content, and text shown next to security information is cleaned first.
 */
import { parseTotp, totp, type ItemPayload, type LoginItem } from "@paopass/core";
import type { FillValues } from "./messages.ts";
import { displayText } from "./instance.ts";

function compact(v: Record<string, string | undefined>): FillValues {
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")) as FillValues;
}

/** The current code, or undefined when the item has no valid TOTP setup. */
export async function totpCode(p: LoginItem): Promise<string | undefined> {
  if (!p.totp) return undefined;
  try {
    return (await totp(parseTotp(p.totp))).code;
  } catch {
    return undefined;
  }
}

/** Username, password and (if any) one-time code. A broken TOTP setup doesn't block the rest. */
export async function loginValues(p: LoginItem): Promise<FillValues> {
  return compact({ username: p.username ?? p.email, "current-password": p.password, "one-time-code": await totpCode(p) });
}

export function subtitle(p: ItemPayload): string {
  switch (p.type) {
    case "login":
      return p.username ?? p.email ?? "";
    case "card":
      return p.number ? `•••• ${p.number.slice(-4)}` : (p.cardholder ?? "");
    case "alias":
      return p.address;
    case "identity":
      return p.fullName ?? ([p.firstName, p.lastName].filter(Boolean).join(" ") || (p.email ?? ""));
    default:
      return "";
  }
}

/**
 * Title and subtitle for a menu row. They are shown next to the page's host and in "Fill X with
 * name, e-mail, phone?": control and bidirectional characters are removed so a title can't
 * reorder or hide the text around it.
 */
export function rowText(p: ItemPayload): { title: string; subtitle: string } {
  return { title: displayText(p.title, 80), subtitle: displayText(subtitle(p), 80) };
}
