import brand from "virtual:brand";
import type { ModePreference } from "@paopass/ui";
import { getPref, setPref } from "./storage.ts";

const allowed = new Set(brand.themes.map((t) => t.id));
const saved = getPref("theme");

export const theme = $state({
  id: saved && allowed.has(saved) ? saved : brand.defaultTheme,
  mode: ((m) => (m === "light" || m === "dark" || m === "system" ? m : "system"))(getPref("mode")) as ModePreference,
});

export function setTheme(id: string) {
  if (!allowed.has(id)) return;
  theme.id = id;
  setPref("theme", id);
  window.__paopassTheme?.set(theme.id, theme.mode);
}

export function setMode(mode: ModePreference) {
  theme.mode = mode;
  setPref("mode", mode);
  window.__paopassTheme?.set(theme.id, theme.mode);
}
