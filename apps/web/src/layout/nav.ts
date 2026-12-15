import type { IconName } from "@paopass/ui";
import { t } from "../lib/i18n.svelte.ts";

export interface NavLink {
  href: string;
  label: string;
  icon: IconName;
  /** Path prefixes that mark this link as current. */
  match: string[];
}

/** Phones and tablets have no browser extension to install: touch-only screens skip the offer. */
export const isTouchOnly = (): boolean => matchMedia("(hover: none) and (pointer: coarse)").matches;

export const toolLinks = (): NavLink[] => [
  { href: "/generator", label: t("Password generator"), icon: "wand", match: ["/generator"] },
  { href: "/aliases", label: t("E-mail aliases"), icon: "at", match: ["/aliases"] },
  { href: "/sends", label: t("Secure send"), icon: "send", match: ["/sends"] },
  { href: "/health", label: t("Password health"), icon: "health", match: ["/health"] },
  { href: "/import", label: t("Import"), icon: "upload", match: ["/import"] },
  ...(isTouchOnly() ? [] : [{ href: "/extension", label: t("Browser extension"), icon: "download" as IconName, match: ["/extension"] }]),
];
