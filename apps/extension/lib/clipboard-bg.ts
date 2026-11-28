/**
 * Background side of copying a secret: write it, then clear it after CLIP_CLEAR_MS even if the
 * popup that asked has closed (Fill closes it). Chrome: the work happens in an offscreen
 * document (the service worker has no DOM). Firefox: the background page has a DOM.
 *
 * The clear is scheduled twice: a timer (precise while the worker is alive) and an alarm
 * (survives the worker being suspended). Only a hash of the copied text is kept, in
 * storage.session, to check (when the optional clipboardRead permission is granted) that the
 * clipboard still holds our text before wiping it.
 */
import { clearClipboard, sha256, writeClipboard } from "./clipboard-dom.ts";
import type { OffscreenCommand, Reply } from "./messages.ts";

/** 30 s in every shipped build; e2e builds shorten it at compile time (WXT_CLIP_CLEAR_MS). */
export const CLIP_CLEAR_MS = Math.max(1000, Number(import.meta.env.WXT_CLIP_CLEAR_MS) || 30_000);
const ALARM = "clipclear";

// Compile-time: the Firefox build has no offscreen code at all (Firefox has no such API).
const OFFSCREEN = !import.meta.env.FIREFOX;
let creating: Promise<void> | null = null;

async function ensureOffscreen() {
  const url = chrome.runtime.getURL("/offscreen.html");
  const existing = await chrome.runtime.getContexts?.({
    contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType],
    documentUrls: [url],
  });
  if (existing?.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url,
      reasons: ["CLIPBOARD" as chrome.offscreen.Reason],
      justification: "Copy a secret and clear it from the clipboard after 30 seconds",
    })
    .catch((e: unknown) => {
      if (!String(e).includes("single offscreen")) throw e;
    })
    .finally(() => (creating = null));
  await creating;
}

async function offscreen(cmd: OffscreenCommand): Promise<boolean> {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage<OffscreenCommand, Reply<boolean> | undefined>(cmd);
  if (!r?.ok) throw new Error(r?.error ?? "clipboard unavailable");
  return r.data;
}

async function canCheck(): Promise<boolean> {
  return chrome.permissions.contains({ permissions: ["clipboardRead"] }).catch(() => false);
}

let timer: ReturnType<typeof setTimeout> | undefined;

export async function copySecret(text: string): Promise<void> {
  if (OFFSCREEN) await offscreen({ target: "offscreen", t: "clip.write", text });
  else await writeClipboard(text);
  await chrome.storage.session.set({ clip: { hash: await sha256(text), at: Date.now() } });
  clearTimeout(timer);
  timer = setTimeout(() => void clearNow(), CLIP_CLEAR_MS);
  await chrome.alarms.create(ALARM, { delayInMinutes: CLIP_CLEAR_MS / 60_000 });
}

export async function clearNow(): Promise<void> {
  const { clip } = await chrome.storage.session.get<{ clip?: { hash: string } }>("clip");
  if (!clip) return;
  await chrome.storage.session.remove("clip");
  clearTimeout(timer);
  await chrome.alarms.clear(ALARM);
  const check = await canCheck();
  if (OFFSCREEN) {
    await offscreen({ target: "offscreen", t: "clip.clear", hash: clip.hash, check }).catch(() => false);
  } else await clearClipboard(clip.hash, check).catch(() => false);
}

export function onClipAlarm(name: string): boolean {
  if (name !== ALARM) return false;
  void clearNow();
  return true;
}
