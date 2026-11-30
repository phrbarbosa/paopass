import { ApiError, LockedDevice, type Session } from "@paopass/core";
import { showToast } from "@paopass/ui";
import { clearClipboardNow } from "./clipboard.ts";
import { t } from "./i18n.svelte.ts";
import { platform } from "./platform.ts";
import { getPref, setPref } from "./storage.ts";

export type Phase = "loading" | "welcome" | "locked" | "kit" | "vault";
export type LockReason = "idle" | "hidden" | "manual" | "session" | null;

export const app = $state({
  phase: "loading" as Phase,
  session: null as Session | null,
  locked: null as LockedDevice | null,
  /** Bumped on every session change so derived lists recompute. */
  rev: 0,
  offline: false,
  lockReason: null as LockReason,
  /** Shown once after sign-up / recovery (Emergency Kit). Kept in memory only. */
  pendingSecretKey: "",
  pendingRecoveryKey: "",
  /** Open the sign-in screen directly in "forgot master password" mode. */
  startRecovery: false,
  /** Right after sign-up: offer the browser extension once (Shell banner). Memory only. */
  offerExtension: false,
  /** /extension opened signed out, and the person chose to sign in (for a setup code). */
  signInForExtension: false,
});

export const prefs = $state({
  autoLockMin: Number(getPref("autolock") ?? 15),
  /** Lock when the tab/app is hidden for this many seconds (-1 = never). */
  lockOnHideSec: Number(getPref("lockhide") ?? -1),
});

export function setAutoLock(min: number) {
  prefs.autoLockMin = min;
  setPref("autolock", String(min));
}
export function setLockOnHide(sec: number) {
  prefs.lockOnHideSec = sec;
  setPref("lockhide", String(sec));
}

export const plat = platform(() => {
  showToast(t("Your session ended. Sign in again."), { kind: "error" });
  void lockNow("session");
});

export async function boot() {
  const locked = await LockedDevice.restore(plat);
  app.locked = locked ?? null;
  app.phase = locked ? "locked" : "welcome";
}

let unsub: (() => void) | undefined;
let stopRealtime: (() => void) | undefined;
export function enterVault(s: Session) {
  unsub?.();
  app.session = s;
  app.lockReason = null;
  unsub = s.onChange(() => app.rev++);
  app.rev++;
  app.phase = app.pendingSecretKey ? "kit" : "vault";
  void backgroundSync();
  stopRealtime = s.startRealtime();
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

export async function lockNow(reason: LockReason = "manual") {
  const s = app.session;
  if (!s) return;
  unsub?.();
  stopRealtime?.();
  clearClipboardNow();
  app.locked = s.lock();
  app.session = null;
  app.lockReason = reason;
  app.phase = "locked";
}

export async function logoutNow() {
  const s = app.session;
  clearClipboardNow();
  unsub?.();
  stopRealtime?.();
  await s?.logout();
  app.session = null;
  app.locked = null;
  app.phase = "welcome";
}

// ----- auto-lock: inactivity, hidden tab; periodic safety-net sync -----
let last = Date.now();
for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) addEventListener(ev, () => (last = Date.now()), { passive: true });
setInterval(() => {
  if (app.session && prefs.autoLockMin > 0 && Date.now() - last > prefs.autoLockMin * 60_000) void lockNow("idle");
}, 10_000);
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
document.addEventListener("visibilitychange", () => {
  clearTimeout(hiddenTimer);
  if (document.visibilityState === "visible") {
    void backgroundSync();
    return;
  }
  if (app.session && prefs.lockOnHideSec >= 0) hiddenTimer = setTimeout(() => void lockNow("hidden"), prefs.lockOnHideSec * 1000);
});
// Realtime pushes do the work; this only covers a dropped WebSocket.
setInterval(() => {
  if (app.session && document.visibilityState === "visible") void backgroundSync();
}, 5 * 60_000);
