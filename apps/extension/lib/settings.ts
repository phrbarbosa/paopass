/** User preferences, stored in chrome.storage.local under "settings" (never secrets). */
import { bool, isRecord, lit, opt, shape } from "./guard.ts";

export const THEMES = ["amber", "ocean", "forest", "graphite", "violet", "contrast"] as const;
export type ThemeId = (typeof THEMES)[number];
export const MODES = ["system", "light", "dark"] as const;
export type Mode = (typeof MODES)[number];
export const LANGS = ["auto", "en", "pt-BR"] as const;
export type LangSetting = (typeof LANGS)[number];
/** Minutes of inactivity before locking; 0 = never (only when the browser closes). */
export const AUTOLOCK = [1, 5, 15, 60, 0] as const;
export type AutoLock = (typeof AUTOLOCK)[number];
/** What the popup opens on: the list of logins or the authenticator (one-time codes). */
export const START_VIEWS = ["list", "codes"] as const;
export type StartView = (typeof START_VIEWS)[number];

export interface Settings {
  autoLockMin: AutoLock;
  /** Lock when the operating system locks the screen. */
  lockOnSystemLock: boolean;
  /** Show the PaoPass icon and menu inside web pages. */
  inlineMenu: boolean;
  theme: ThemeId;
  mode: Mode;
  lang: LangSetting;
  startView: StartView;
}

export const DEFAULT_SETTINGS: Settings = {
  autoLockMin: 15,
  lockOnSystemLock: true,
  inlineMenu: true,
  theme: "amber",
  mode: "system",
  lang: "auto",
  startView: "list",
};

const FIELDS = {
  autoLockMin: lit(...AUTOLOCK),
  lockOnSystemLock: bool,
  inlineMenu: bool,
  theme: lit(...THEMES),
  mode: lit(...MODES),
  lang: lit(...LANGS),
  startView: lit(...START_VIEWS),
};

/** Validates a partial update coming from the popup. */
export const isSettingsPatch = shape(Object.fromEntries(Object.entries(FIELDS).map(([k, c]) => [k, opt(c)])));

/** Reads stored settings, dropping anything invalid (storage may hold an older format). */
export function parseSettings(v: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (!isRecord(v)) return out;
  for (const [k, check] of Object.entries(FIELDS)) if (check(v[k])) Object.assign(out, { [k]: v[k] });
  return out;
}

export async function loadSettings(): Promise<Settings> {
  return parseSettings((await chrome.storage.local.get("settings")).settings);
}
