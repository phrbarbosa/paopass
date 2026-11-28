/**
 * Content script: shows the in-page PaoPass icon/menu, fills on explicit request and notices
 * submitted credentials.
 *
 * It never fills on page load (that would let an injected invisible form harvest secrets):
 * a fill only happens when the background sends a command, which it only does after a user
 * action in the popup, in the inline menu iframe, or the keyboard shortcut. The command names
 * the origin it is meant for and is refused here if this frame's origin differs; every field is
 * re-checked for real visibility right before a value is written (lib/forms.ts).
 */
import { t } from "../lib/i18n.ts";
import { InlineHost } from "../lib/inline-host.ts";
import { isContentCommand, type ContentCommand, type ContentRequest, type InlineKind, type Reply } from "../lib/messages.ts";
import {
  capture,
  fillByKey,
  fillEmail,
  fillLogin,
  fillNewPassword,
  fillOtp,
  lonelyUsernameField,
  menuFor,
  passwordFields,
  setIgnoredHosts,
} from "../lib/forms.ts";
import { parseSettings } from "../lib/settings.ts";

async function send<T>(m: ContentRequest): Promise<T | undefined> {
  try {
    const r = await chrome.runtime.sendMessage<ContentRequest, Reply<T> | undefined>(m);
    return r?.ok ? r.data : undefined;
  } catch {
    return undefined; // extension reloaded / background unavailable
  }
}

export default defineContentScript({
  matches: ["http://*/*", "https://*/*"],
  allFrames: true,
  runAt: "document_idle",
  main() {
    let inlineMenu = true;
    void chrome.storage.local.get("settings").then((s) => (inlineMenu = parseSettings(s.settings).inlineMenu));
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && ch.settings) {
        inlineMenu = parseSettings(ch.settings.newValue).inlineMenu;
        if (!inlineMenu) ui.hideAll();
      }
    });

    const ui = new InlineHost({
      iconLabel: t("inline.iconLabel"),
      open: async (kind: InlineKind, email: boolean) => (await send<{ token: string }>({ t: "inline.open", kind, email }))?.token,
      closed: (token) => void send({ t: "inline.closed", token }),
    });

    function fill(msg: Extract<ContentCommand, { t: "fill" }>): boolean {
      const anchor = msg.token && ui.token === msg.token ? ui.anchor : undefined;
      // Our own UI must never sit over a field while its visibility is checked.
      ui.hideAll();
      setIgnoredHosts(ui.hosts);
      const v = msg.values;
      switch (msg.mode) {
        case "login": {
          const filled = fillLogin(v, anchor);
          return filled || (v["one-time-code"] ? fillOtp(v["one-time-code"], anchor) : false);
        }
        case "otp":
          return fillOtp(v["one-time-code"], anchor);
        case "signup": {
          let filled = fillNewPassword(v["new-password"], anchor);
          if (v.email) filled = fillEmail(v.email, anchor) || filled;
          return filled;
        }
        case "card":
        case "identity":
          return fillByKey(v, anchor) || (v.email ? fillEmail(v.email, anchor) : false);
      }
    }

    chrome.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
      if (sender.id !== chrome.runtime.id || !isContentCommand(raw)) return;
      const msg = raw;
      switch (msg.t) {
        case "probe":
          reply({ hasLogin: passwordFields().length > 0 || !!lonelyUsernameField() });
          return;
        case "fill":
          if (msg.expectedOrigin !== location.origin) return;
          reply({ filled: fill(msg) });
          return;
        case "inline.close":
          ui.closeToken(msg.token);
          return;
        case "inline.resize":
          ui.resize(msg.token, msg.height);
          return;
        case "offerSave":
          if (window === window.top && inlineMenu && !ui.isOpen("save")) void ui.openMenu(undefined, "save", false);
          return;
      }
    });

    // ---- inline icon: shown on the focused login / sign-up / OTP / card / address field
    const target = (e: Event) => (e.composedPath()[0] ?? e.target) as Element | null;
    document.addEventListener(
      "focusin",
      (e) => {
        if (!inlineMenu || !e.isTrusted) return;
        const el = target(e);
        if (!el || ui.hosts.includes(el)) return;
        const m = menuFor(el);
        if (m && el instanceof HTMLElement) ui.showIcon(el, m.kind, m.email);
        else if (ui.iconFor !== el) ui.hideIcon();
      },
      true,
    );
    document.addEventListener(
      "focusout",
      (e) => {
        const el = target(e);
        // Keep the icon while the menu for this field is open (focus moved into our iframe).
        setTimeout(() => {
          if (el === ui.iconFor && !ui.isOpen() && document.activeElement !== el) ui.hideIcon();
        }, 150);
      },
      true,
    );
    document.addEventListener(
      "keydown",
      (e) => {
        if (!e.isTrusted) return;
        const el = target(e);
        if (e.key === "Escape" && ui.isOpen()) ui.close();
        else if (e.key === "ArrowDown" && e.altKey && el instanceof HTMLElement && el === ui.iconFor) {
          const m = menuFor(el);
          if (m) {
            e.preventDefault();
            void ui.openMenu(el, m.kind, m.email, true);
          }
        }
      },
      true,
    );
    document.addEventListener(
      "mousedown",
      (e) => {
        if (e.isTrusted && ui.isOpen() && !ui.isOpen("save") && !ui.hosts.includes(target(e)!)) ui.close();
      },
      true,
    );
    let raf = 0;
    const reflow = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => ui.reposition());
    };
    addEventListener("scroll", reflow, { capture: true, passive: true });
    addEventListener("resize", reflow, { passive: true });
    addEventListener("pagehide", () => ui.hideAll());

    // ---- after a navigation, the top frame shows a pending "Save login?" prompt
    if (window === window.top)
      void send<boolean>({ t: "pendingPrompt" }).then((show) => {
        if (show && inlineMenu) void ui.openMenu(undefined, "save", false);
      });

    // ---- submitted credentials → background decides whether to offer saving them
    let last = "";
    const report = (pw?: HTMLInputElement) => {
      const c = capture(pw);
      if (!c) return;
      const key = `${c.username}\u0000${c.password}`;
      if (key === last) return;
      last = key;
      void send({ t: "submitted", username: c.username.slice(0, 1024), password: c.password.slice(0, 1024) });
    };

    // Classic form submits.
    document.addEventListener(
      "submit",
      (e) => {
        const form = e.target as HTMLFormElement;
        const pw = passwordFields(form)[0];
        if (pw) report(pw);
      },
      true,
    );
    // SPA logins: Enter in a password field, or clicking a button near one.
    document.addEventListener(
      "keydown",
      (e) => {
        const el = target(e);
        if (e.key === "Enter" && el instanceof HTMLInputElement && el.type === "password") report(el);
      },
      true,
    );
    document.addEventListener(
      "click",
      (e) => {
        const b = target(e)?.closest?.("button, input[type=submit], [role=button]");
        if (!b) return;
        const scope = (b as HTMLButtonElement).form ?? b.closest("form") ?? document;
        const pw = passwordFields(scope)[0];
        if (pw?.value) report(pw);
      },
      true,
    );
  },
});
