/**
 * Clipboard access from a document that is not focused (Chrome offscreen document, Firefox
 * background page). `navigator.clipboard` needs focus there, so we use the copy/paste events
 * with `document.execCommand`, which extensions may call with the clipboardWrite (and, for
 * reading, the optional clipboardRead) permission.
 */

export async function writeClipboard(text: string): Promise<void> {
  let done = false;
  const onCopy = (e: ClipboardEvent) => {
    e.preventDefault();
    e.clipboardData?.setData("text/plain", text);
    done = !!e.clipboardData;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    // A selection is needed for execCommand("copy") to fire the event in some engines.
    const ta = document.createElement("textarea");
    ta.value = text || " ";
    document.body.appendChild(ta);
    ta.select();
    // execCommand is the only clipboard API that works in an unfocused document.
    document.execCommand("copy");
    ta.remove();
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  if (!done) await navigator.clipboard.writeText(text);
}

/** Current clipboard text, or undefined when reading is not permitted. */
export async function readClipboard(): Promise<string | undefined> {
  let value: string | undefined;
  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    value = e.clipboardData?.getData("text/plain");
  };
  document.addEventListener("paste", onPaste, true);
  try {
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    ta.focus();
    const ok = document.execCommand("paste");
    ta.remove();
    if (!ok && value === undefined) value = await navigator.clipboard.readText().catch(() => undefined);
  } finally {
    document.removeEventListener("paste", onPaste, true);
  }
  return value;
}

export async function sha256(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Clear the clipboard; with `check`, only if it still holds the text whose hash is `hash`. */
export async function clearClipboard(hash: string, check: boolean): Promise<boolean> {
  if (check) {
    const cur = await readClipboard();
    if (cur !== undefined && (await sha256(cur)) !== hash) return false; // the user copied something else
  }
  await writeClipboard("");
  return true;
}
