import { showToast } from "@paopass/ui";
import { t } from "./i18n.svelte.ts";
import { friendlyError } from "./errors.ts";

let timer: ReturnType<typeof setTimeout> | undefined;
let lastCopied = "";
export const CLEAR_AFTER_MS = 30_000;

async function clear() {
  // Reading the clipboard first would trigger a permission prompt, so we overwrite it.
  try {
    await navigator.clipboard.writeText("");
  } catch {
    /* tab not focused: the browser refuses; nothing else we can do from a web page */
  }
  lastCopied = "";
}

/** Wipe now (on lock/logout) if we put a secret there. */
export function clearClipboardNow() {
  clearTimeout(timer);
  if (lastCopied) void clear();
}

/** Copy a value; secrets are wiped from the clipboard after 30 s while this tab is open. */
export async function copy(value: string, label: string, opts: { secret?: boolean } = { secret: true }): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
  } catch (e) {
    showToast(friendlyError(e), { kind: "error" });
    return;
  }
  clearTimeout(timer);
  if (opts.secret !== false) {
    lastCopied = value;
    timer = setTimeout(() => void clear(), CLEAR_AFTER_MS);
    showToast(t("{label} copied. The clipboard clears in 30 s.", { label }), { kind: "success" });
  } else showToast(t("{label} copied.", { label }), { kind: "success" });
}

/** Save bytes as a download (never rendered inline in this origin). */
export function download(bytes: BlobPart, name: string, type = "application/octet-stream") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.rel = "noopener";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
