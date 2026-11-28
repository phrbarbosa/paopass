/**
 * Inline menu page (inline.html), framed inside web pages by the content script.
 *
 * It learns its session token from exactly one source: a postMessage from its parent window
 * (the content script in the frame that opened it), validated for shape. A page that frames
 * this URL by itself has no token, and a forged message carries a token the background does
 * not know (it is 192 random bits), so either way the menu shows nothing.
 */
import { mount } from "svelte";
import Inline from "./Inline.svelte";
import { isTokenHandoff } from "../../lib/messages.ts";
import { initUi } from "../../lib/theme.ts";
import "../../lib/tokens.css";
import "../../lib/ui/base.css";
import "./inline.css";

const tokens: string[] = [];
let wake: (() => void) | undefined;
// Registered before anything async, so the handoff sent on the iframe's `load` is not missed.
addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window.parent || !isTokenHandoff(e.data) || tokens.length >= 3) return;
  tokens.push((e.data as { token: string }).token);
  wake?.();
});

function nextToken(): Promise<string> {
  const t = tokens.shift();
  if (t) return Promise.resolve(t);
  return new Promise((resolve) => (wake = () => resolve(tokens.shift()!)));
}

void initUi().then(() => mount(Inline, { target: document.getElementById("app")!, props: { nextToken } }));
