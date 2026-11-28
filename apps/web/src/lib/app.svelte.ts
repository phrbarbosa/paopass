import { ApiError, LockedDevice, type Session } from "@paopass/core";
import { platform } from "./platform.ts";
import { t } from "./i18n.ts";

export type Phase = "loading" | "welcome" | "locked" | "kit" | "vault";

export const app = $state({
  phase: "loading" as Phase,
  session: null as Session | null,
  locked: null as LockedDevice | null,
  /** Bumped on every session change so derived lists recompute. */
  rev: 0,
  offline: false,
  pendingSecretKey: "" as string,
  pendingRecoveryKey: "" as string,
  toast: "" as string,
  autoLockMin: Number(safeGet("paopass:autolock") ?? 15),
});

function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  app.toast = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (app.toast = ""), 4000);
}

export const plat = platform(() => {
  toast(t("Session ended. Log in again."));
  void lockNow();
});

export async function boot() {
  const locked = await LockedDevice.restore(plat);
  app.locked = locked ?? null;
  app.phase = locked ? "locked" : "welcome";
}

let unsub: (() => void) | undefined;
export function enterVault(s: Session) {
  unsub?.();
  app.session = s;
  unsub = s.onChange(() => app.rev++);
  app.rev++;
  app.phase = app.pendingSecretKey ? "kit" : "vault";
  void backgroundSync();
  s.startRealtime();
}

export async function backgroundSync() {
  const s = app.session;
  if (!s) return;
  try {
    await s.sync();
    app.offline = false;
  } catch (e) {
    if (e instanceof ApiError && e.code === "session_lost") return;
    app.offline = true;
  }
}

export async function lockNow() {
  const s = app.session;
  if (!s) return;
  unsub?.();
  app.locked = s.lock();
  app.session = null;
  app.phase = "locked";
}

// ----- auto-lock on inactivity & periodic sync while visible -----
let last = Date.now();
for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) addEventListener(ev, () => (last = Date.now()), { passive: true });
setInterval(() => {
  if (app.session && Date.now() - last > app.autoLockMin * 60_000) void lockNow();
}, 15_000);
// Realtime hints do the work; this is only a safety net if the WebSocket is down.
setInterval(() => {
  if (app.session && document.visibilityState === "visible") void backgroundSync();
}, 5 * 60_000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void backgroundSync();
});
