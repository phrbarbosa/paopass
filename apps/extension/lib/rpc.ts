import type { InlineRequest, PopupRequest, Reply } from "./messages.ts";

/** Extension page → background request; throws the background's error (an i18n key or text). */
export async function rpc<T = unknown>(m: PopupRequest | InlineRequest): Promise<T> {
  const r = await chrome.runtime.sendMessage<PopupRequest | InlineRequest, Reply<T> | undefined>(m);
  if (!r) throw new Error("err.generic");
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

/**
 * Copy through the background, which clears the clipboard after 30 s even when this page
 * closes (Fill closes the popup). Returns the delay in seconds.
 */
export async function copy(text: string): Promise<number> {
  const r = await rpc<{ clearsInMs: number }>({ t: "copy", text });
  return Math.round(r.clearsInMs / 1000);
}
