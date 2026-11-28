/**
 * Applies the user's theme, mode and language to an extension page (popup, inline menu).
 * Theming is only `data-theme` / `data-mode` on <html>; lib/tokens.css does the rest.
 * The last choice is cached in the extension origin's localStorage (not secret) so the first
 * paint already has the right colors; chrome.storage.local stays the source of truth.
 */
import { setLang } from "./i18n.ts";
import { DEFAULT_SETTINGS, parseSettings, type Mode, type Settings } from "./settings.ts";

const CACHE = "paopass:ui";

function resolveMode(mode: Mode): "light" | "dark" {
  if (mode !== "system") return mode;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

let current: Settings = DEFAULT_SETTINGS;

export function applyUi(s: Settings) {
  current = s;
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.mode = resolveMode(s.mode);
  setLang(s.lang);
  try {
    localStorage.setItem(CACHE, JSON.stringify({ theme: s.theme, mode: s.mode, lang: s.lang }));
  } catch {
    /* storage disabled: fine */
  }
}

/** Apply cached settings synchronously, then the stored ones; calls `onChange` on updates. */
export function initUi(onChange?: (s: Settings) => void): Promise<Settings> {
  let cached: unknown;
  try {
    cached = JSON.parse(localStorage.getItem(CACHE) ?? "null");
  } catch {
    cached = null;
  }
  applyUi(parseSettings(cached));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyUi(current));
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local" || !ch.settings) return;
    applyUi(parseSettings(ch.settings.newValue));
    onChange?.(current);
  });
  return chrome.storage.local.get("settings").then((r) => {
    applyUi(parseSettings(r.settings));
    return current;
  });
}
