/** Which screen opens first after unlocking, on this device (a preference, never synced). */
import { getPref, setPref } from "./storage.ts";

export type StartScreen = "items" | "authenticator";
export const START_PATH: Record<StartScreen, string> = { items: "/items", authenticator: "/authenticator" };

export function startScreen(): StartScreen {
  return getPref("start") === "authenticator" ? "authenticator" : "items";
}
export function setStartScreen(v: StartScreen): void {
  setPref("start", v);
}
