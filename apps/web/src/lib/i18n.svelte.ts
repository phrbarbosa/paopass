/**
 * Reactive i18n. English source strings are the keys (short ids like "kit.explain" for long
 * texts, resolved from en.ts); pt.ts maps them. `scripts/i18n-check.mjs` fails CI when a
 * string used in the code has no translation.
 * Changing the language re-renders in place (no reload, the vault stays unlocked).
 */
import { setUiText } from "@paopass/ui";
import { en } from "./locales/en.ts";
import { pt } from "./locales/pt.ts";
import { getPref, setPref } from "./storage.ts";
import { isDefaultPersonal } from "./vault-name.ts";

export type Lang = "en" | "pt";
export const LANGS: { id: Lang; label: string }[] = [
  { id: "pt", label: "Português (Brasil)" },
  { id: "en", label: "English" },
];

const initial = ((): Lang => {
  const saved = getPref("lang");
  if (saved === "en" || saved === "pt") return saved;
  return navigator.language.toLowerCase().startsWith("pt") ? "pt" : "en";
})();

export const i18n = $state({ lang: initial });

export function t(key: string, vars: Record<string, string | number> = {}): string {
  let s = (i18n.lang === "pt" ? pt[key] : undefined) ?? en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** Plural: tn(3, "{n} item", "{n} items"). */
export function tn(n: number, one: string, other: string, vars: Record<string, string | number> = {}): string {
  const rule = new Intl.PluralRules(i18n.lang === "pt" ? "pt-BR" : "en").select(n);
  return t(rule === "one" ? one : other, { n: n.toLocaleString(locale()), ...vars });
}

export const locale = () => (i18n.lang === "pt" ? "pt-BR" : "en");

export function fmtDate(ms: number | null | undefined, style: "medium" | "short" = "medium"): string {
  if (!ms) return t("Never");
  return new Date(ms).toLocaleString(locale(), { dateStyle: style, timeStyle: "short" });
}

export function fmtRelative(ms: number | null | undefined): string {
  if (!ms) return t("Never");
  const diff = (ms - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return fmtDate(ms, "medium");
}

function applyUiText() {
  setUiText({
    show: t("Show"),
    hide: t("Hide"),
    copy: t("Copy"),
    copied: t("Copied"),
    close: t("Close"),
    cancel: t("Cancel"),
    confirm: t("Confirm"),
    dismiss: t("Dismiss"),
    generate: t("Generate"),
    more: t("More actions"),
    loading: t("Loading…"),
    strength: [t("Very weak"), t("Weak"), t("Fair"), t("Strong"), t("Very strong")],
    bits: t("bits"),
  });
  document.documentElement.lang = i18n.lang === "pt" ? "pt-BR" : "en";
}

export function setLang(l: Lang) {
  i18n.lang = l;
  setPref("lang", l);
  applyUiText();
}

applyUiText();

/** A vault's display name: the default personal vault name follows the UI language. */
export function vaultName(v: { kind: string; name: string }): string {
  return isDefaultPersonal(v) ? t("Personal") : v.name;
}
