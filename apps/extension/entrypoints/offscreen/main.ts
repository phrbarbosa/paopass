/**
 * Chrome offscreen document (reason CLIPBOARD): the MV3 service worker has no DOM, so the
 * background asks this page to write and clear the clipboard. It only acts on validated
 * commands from our own extension and keeps nothing.
 */
import { clearClipboard, writeClipboard } from "../../lib/clipboard-dom.ts";
import { isOffscreenCommand } from "../../lib/messages.ts";

chrome.runtime.onMessage.addListener((msg: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !isOffscreenCommand(msg)) return;
  const done = msg.t === "clip.write" ? writeClipboard(msg.text).then(() => true) : clearClipboard(msg.hash, msg.check);
  done.then(
    (ok) => reply({ ok: true, data: ok }),
    (e: unknown) => reply({ ok: false, error: String(e) }),
  );
  return true;
});
