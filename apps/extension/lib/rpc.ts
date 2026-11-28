import type { PopupRequest, Reply } from "./messages.ts";

export async function rpc<T = unknown>(m: PopupRequest): Promise<T> {
  const r = await chrome.runtime.sendMessage<PopupRequest, Reply<T> | undefined>(m);
  if (!r) throw new Error("background not available");
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

let clearTimer: ReturnType<typeof setTimeout> | undefined;
export async function copy(v: string) {
  await navigator.clipboard.writeText(v);
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => void navigator.clipboard.writeText("").catch(() => {}), 30_000);
}
