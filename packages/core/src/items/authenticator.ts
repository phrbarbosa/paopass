/**
 * The authenticator view: every one-time code setup in the vault, one row per code, like an
 * authenticator app. A login's own `totp` and any custom field of kind "totp" each give a row.
 */
import type { ItemPayload } from "./model.ts";

export interface AuthenticatorEntry {
  /** Stable within one item: "totp" for a login's own code, "field:<n>" for the n-th custom field. */
  key: string;
  itemId: string;
  vaultId: string;
  title: string;
  /** Who the code is for: the login's username or e-mail, or the custom field's name. */
  subtitle: string;
  /** otpauth:// URI or bare secret (a secret: never send it where the payload wouldn't go). */
  uri: string;
  favorite: boolean;
}

interface Source {
  id: string;
  vaultId: string;
  trashed: boolean;
  payload: ItemPayload;
}

/** Rows for the items given (trashed items are left out), favorites first, then by title. */
export function authenticatorEntries(items: readonly Source[]): AuthenticatorEntry[] {
  const out: AuthenticatorEntry[] = [];
  for (const it of items) {
    if (it.trashed) continue;
    const p = it.payload;
    const base = { itemId: it.id, vaultId: it.vaultId, title: p.title, favorite: p.totpFavorite === true };
    if (p.type === "login" && p.totp?.trim()) out.push({ ...base, key: "totp", subtitle: p.username ?? p.email ?? "", uri: p.totp.trim() });
    (p.fields ?? []).forEach((f, n) => {
      if (f.kind === "totp" && f.value?.trim()) out.push({ ...base, key: `field:${n}`, subtitle: f.name, uri: f.value.trim() });
    });
  }
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  return out.sort(
    (a, b) => Number(b.favorite) - Number(a.favorite) || collator.compare(a.title, b.title) || collator.compare(a.subtitle, b.subtitle),
  );
}

/** Case-insensitive match on title and subtitle (never on the secret). */
export function matchesAuthenticator(e: Pick<AuthenticatorEntry, "title" | "subtitle">, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || e.title.toLowerCase().includes(q) || e.subtitle.toLowerCase().includes(q);
}
