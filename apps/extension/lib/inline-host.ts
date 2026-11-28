/**
 * In-page UI host (content script side).
 *
 * Isolation: everything lives in a CLOSED shadow root on one host element, so page scripts
 * cannot reach our nodes, and every style is set inline with !important so page CSS cannot
 * restyle them. The menu itself is an <iframe> of an extension page (inline.html): the page
 * cannot read or script it (cross-origin), and the clicks it receives are the user's own.
 *
 * The iframe learns which inline session it serves from a single postMessage carrying an
 * unguessable token, sent with the extension origin as explicit target (never "*"): if the
 * page navigates the iframe elsewhere, the browser drops the message. Everything else goes
 * through chrome.runtime messaging via the background.
 *
 * Anti-clickjacking: while the iframe is open we re-check, on every animation-frame tick and
 * on DOM mutations, that the host is still attached and unstyled, that neither it nor <html>
 * has any visual effect (opacity, filter, transform, zoom, blend mode, mask, clip), and that
 * hit tests over the iframe rectangle land on our host (nothing drawn on top). Otherwise the
 * iframe is closed at once. What an embedding page does to the <iframe> this document lives
 * in is invisible from here; only IntersectionObserver v2 inside the menu sees it (see
 * lib/visibility.ts).
 */
import { EFFECT_PROPS, clipRect, effectsIdentity, rect, samplePoints, usable, type EffectStyle } from "./geometry.ts";
import { svgIcon } from "./icons.ts";
import type { InlineKind } from "./messages.ts";

const Z = "2147483647";

function effectStyle(s: CSSStyleDeclaration): EffectStyle {
  return Object.fromEntries(Object.entries(EFFECT_PROPS).map(([k, prop]) => [k, s.getPropertyValue(prop)])) as unknown as EffectStyle;
}

function css(el: HTMLElement | SVGElement, props: Record<string, string>) {
  for (const [k, v] of Object.entries(props)) el.style.setProperty(k, v, "important");
}

export interface InlineHostOptions {
  /** Ask the background for a session token (for the menu of `field`, if any). */
  open(kind: InlineKind, email: boolean, field: HTMLElement | undefined): Promise<string | undefined>;
  /** Tell the background the session ended. */
  closed(token: string): void;
  iconLabel: string;
}

interface Menu {
  token: string;
  kind: InlineKind;
  frame: HTMLIFrameElement;
  field?: HTMLElement;
  height: number;
  openedAt: number;
}

export class InlineHost {
  private host: HTMLElement | null = null;
  private root: ShadowRoot | null = null;
  private icon: HTMLButtonElement | null = null;
  private iconField: HTMLElement | null = null;
  private menu: Menu | null = null;
  private iconKind: { kind: InlineKind; email: boolean } | null = null;
  private watch = 0;
  private observer: MutationObserver | null = null;
  private hostStyle = "";

  constructor(private readonly o: InlineHostOptions) {}

  /** Elements that are ours (excluded from the fields' coverage hit tests). */
  get hosts(): Element[] {
    return this.host ? [this.host] : [];
  }

  get token(): string | undefined {
    return this.menu?.token;
  }

  get anchor(): HTMLElement | undefined {
    return this.menu?.field;
  }

  isOpen(kind?: InlineKind): boolean {
    return !!this.menu && (!kind || this.menu.kind === kind);
  }

  private ensureHost(): ShadowRoot {
    if (this.host?.isConnected && this.root) return this.root;
    this.host = document.createElement("paopass-ui");
    this.root = this.host.attachShadow({ mode: "closed" });
    css(this.host, {
      all: "initial",
      position: "fixed",
      top: "0",
      left: "0",
      width: "0",
      height: "0",
      overflow: "visible",
      "z-index": Z,
      display: "block",
      opacity: "1",
      visibility: "visible",
      transform: "none",
      filter: "none",
      "pointer-events": "none",
    });
    this.hostStyle = this.host.getAttribute("style") ?? "";
    document.documentElement.appendChild(this.host);
    return this.root;
  }

  // ------------------------------------------------------------------ icon

  showIcon(field: HTMLElement, kind: InlineKind, email: boolean) {
    const root = this.ensureHost();
    this.iconField = field;
    this.iconKind = { kind, email };
    if (!this.icon) {
      const b = document.createElement("button");
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("aria-label", this.o.iconLabel);
      b.title = this.o.iconLabel;
      css(b, {
        all: "initial",
        position: "fixed",
        width: "22px",
        height: "22px",
        "border-radius": "6px",
        background: "#a35f00",
        color: "#ffffff",
        display: "flex",
        "align-items": "center",
        "justify-content": "center",
        cursor: "pointer",
        "pointer-events": "auto",
        "box-shadow": "0 1px 2px rgba(0,0,0,.3)",
      });
      b.appendChild(svgIcon("key", 14));
      // Keep focus in the field; a synthetic click (isTrusted false) from the page does nothing.
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", (e) => {
        if (!e.isTrusted || !this.iconField || !this.iconKind) return;
        e.preventDefault();
        e.stopPropagation();
        if (this.menu) this.close();
        else void this.openMenu(this.iconField, this.iconKind.kind, this.iconKind.email);
      });
      this.icon = b;
      root.appendChild(b);
    }
    this.positionIcon();
  }

  hideIcon() {
    this.icon?.remove();
    this.icon = null;
    this.iconField = null;
    this.iconKind = null;
  }

  get iconFor(): HTMLElement | null {
    return this.iconField;
  }

  private positionIcon() {
    if (!this.icon || !this.iconField) return;
    const r = this.iconField.getBoundingClientRect();
    if (!this.iconField.isConnected || r.width < 30 || r.height < 14) return this.hideIcon();
    const size = Math.min(22, Math.max(16, r.height - 8));
    css(this.icon, {
      width: `${size}px`,
      height: `${size}px`,
      left: `${Math.round(r.right - size - 6)}px`,
      top: `${Math.round(r.top + (r.height - size) / 2)}px`,
    });
  }

  // ------------------------------------------------------------------ menu / prompt

  async openMenu(field: HTMLElement | undefined, kind: InlineKind, email: boolean, focus = false): Promise<boolean> {
    this.close();
    const token = await this.o.open(kind, email, field);
    if (!token) return false;
    const root = this.ensureHost();
    const frame = document.createElement("iframe");
    // Chrome: getURL returns the per-session dynamic URL (use_dynamic_url), but the loaded
    // document's origin is the extension id. Firefox: the per-install UUID origin.
    const src = chrome.runtime.getURL("/inline.html");
    const targetOrigin = src.startsWith("chrome-extension:")
      ? `chrome-extension://${chrome.runtime.id}`
      : chrome.runtime.getURL("/").replace(/\/$/, "");
    frame.setAttribute("title", "PaoPass");
    frame.setAttribute("tabindex", "0");
    frame.setAttribute("scrolling", "no");
    css(frame, {
      all: "initial",
      position: "fixed",
      border: "0",
      "border-radius": "10px",
      "box-shadow": "0 8px 28px rgba(0,0,0,.28)",
      background: "transparent",
      "color-scheme": "normal",
      "pointer-events": "auto",
      display: "block",
      opacity: "1",
      visibility: "visible",
      width: "340px",
      height: "0px",
    });
    frame.addEventListener("load", () => {
      // Explicit target origin: if the page navigated our frame, the token goes nowhere.
      frame.contentWindow?.postMessage({ paopass: "token", token }, targetOrigin);
      if (focus) frame.focus();
    });
    frame.src = src;
    this.menu = { token, kind, frame, field, height: kind === "save" ? 150 : 120, openedAt: Date.now() };
    root.appendChild(frame);
    this.position();
    this.startWatch();
    return true;
  }

  private is(token: string): boolean {
    // Not a secret comparison: the token is only a handle for our own iframe.
    return !!this.menu && Object.is(this.menu.token, token);
  }

  resize(token: string, height: number) {
    if (!this.menu || !this.is(token)) return;
    this.menu.height = Math.max(40, Math.min(height, 480));
    this.position();
  }

  /** Close the menu (and notify the background unless it asked us to). */
  close(notify = true) {
    const m = this.menu;
    if (!m) return;
    this.menu = null;
    m.frame.remove();
    this.stopWatch();
    if (notify) this.o.closed(m.token);
  }

  closeToken(token: string) {
    if (this.is(token)) this.close(false);
  }

  /** Remove everything (before filling, so our UI never counts as covering a field). */
  hideAll() {
    this.close();
    this.hideIcon();
  }

  reposition() {
    this.positionIcon();
    this.position();
  }

  private position() {
    const m = this.menu;
    if (!m) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(360, vw - 16);
    let left: number;
    let top: number;
    if (m.kind === "save" || !m.field) {
      left = vw - w - 16;
      top = 16;
    } else {
      const r = m.field.getBoundingClientRect();
      if (!m.field.isConnected || r.bottom < 0 || r.top > vh) return this.close();
      left = Math.max(8, Math.min(r.left, vw - w - 8));
      const below = vh - r.bottom - 8;
      top = below >= m.height || below >= r.top - 8 ? r.bottom + 4 : Math.max(8, r.top - 4 - m.height);
    }
    const h = Math.min(m.height, vh - top - 8);
    css(m.frame, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${Math.round(w)}px`, height: `${Math.round(h)}px` });
  }

  // ------------------------------------------------------------------ anti-clickjacking

  private startWatch() {
    this.stopWatch();
    const tick = () => {
      if (!this.menu) return;
      if (!this.intact()) {
        this.close();
        return;
      }
      this.watch = requestAnimationFrame(tick);
    };
    this.watch = requestAnimationFrame(tick);
    this.observer = new MutationObserver(() => {
      if (this.menu && !this.intact()) this.close();
    });
    this.observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"], childList: true });
    if (document.body) this.observer.observe(document.body, { attributes: true, attributeFilter: ["style", "class"] });
    if (this.host) this.observer.observe(this.host, { attributes: true });
  }

  private stopWatch() {
    cancelAnimationFrame(this.watch);
    this.observer?.disconnect();
    this.observer = null;
  }

  /** Is our iframe fully visible and not covered by anything the page drew? */
  private intact(): boolean {
    const m = this.menu;
    const host = this.host;
    if (!m || !host?.isConnected || !m.frame.isConnected) return false;
    if ((host.getAttribute("style") ?? "") !== this.hostStyle) return false;
    if (host.parentElement !== document.documentElement) return false;
    // The host and every ancestor (only <html>: the host is its direct child) must draw us
    // unchanged: no opacity, filter, transform, zoom, blend mode, mask or clip.
    const chain = [host, document.documentElement].map((n) => effectStyle(getComputedStyle(n)));
    if (!chain.every(effectsIdentity)) return false;
    const fr = m.frame.getBoundingClientRect();
    const visible = clipRect(rect(fr.left, fr.top, fr.width, fr.height), [rect(0, 0, window.innerWidth, window.innerHeight)]);
    if (!usable(visible)) return false;
    return samplePoints(visible).every(([x, y]) => document.elementFromPoint(x, y) === host);
  }
}
