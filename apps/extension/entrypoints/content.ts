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
import {
  isContentCommand,
  type ContentCommand,
  type ContentRequest,
  type InlineKind,
  type ProbeResult,
  type Reply,
} from "../lib/messages.ts";
import {
  capture,
  fillByKey,
  fillEmail,
  fillLogin,
  fillNewPassword,
  fillOtp,
  lonelyUsernameField,
  menuFor,
  noteUserInput,
  otpField,
  passwordFields,
  planByKey,
  setIgnoredHosts,
  typedByUser,
  type FillPlan,
} from "../lib/forms.ts";
import { parseSettings } from "../lib/settings.ts";
import { tracksVisibility } from "../lib/visibility.ts";

/** How long after a click or key press the user counts as active (Chrome's transient activation is 5 s). */
const GESTURE_MS = 5_000;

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

    // Without IntersectionObserver v2 a subframe cannot tell whether the page that embeds it
    // fades, blurs or covers it, so it shows no in-page UI there (lib/visibility.ts).
    const inlineHere = window === window.top || tracksVisibility();

    /** Card / identity menus: the fields chosen when the menu opened, by session token. */
    const plans = new Map<string, FillPlan>();

    const ui = new InlineHost({
      iconLabel: t("inline.iconLabel"),
      open: async (kind: InlineKind, email: boolean, field: HTMLElement | undefined) => {
        let plan: FillPlan | undefined;
        if ((kind === "card" || kind === "identity") && field) {
          setIgnoredHosts(ui.hosts); // the icon sits inside the field
          plan = planByKey(field);
        }
        const token = (await send<{ token: string }>({ t: "inline.open", kind, email, ...(plan ? { fields: plan.keys } : {}) }))?.token;
        plans.clear();
        if (token && plan) plans.set(token, plan);
        return token;
      },
      closed: (token) => void send({ t: "inline.closed", token }),
    });

    function fill(msg: Extract<ContentCommand, { t: "fill" }>): boolean {
      const ours = !!msg.token && ui.token === msg.token;
      const anchor = ours ? ui.anchor : undefined;
      const plan = ours ? plans.get(msg.token!) : undefined;
      plans.clear();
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
          // Only the fields planned (and listed in the menu) when the user opened it.
          return plan ? fillByKey(v, plan.fields) : false;
      }
    }

    /** Is the focused element of this frame a field we can fill a login or code into? */
    function loginFocused(): boolean {
      const el = document.activeElement;
      if (!(el instanceof HTMLInputElement)) return false;
      const m = menuFor(el);
      return m?.kind === "login" || m?.kind === "otp";
    }

    // ---- user activation: a gesture in the last few seconds
    let lastGesture = 0;
    for (const type of ["pointerdown", "keydown"] as const)
      document.addEventListener(
        type,
        (e) => {
          if (e.isTrusted) lastGesture = Date.now();
        },
        { capture: true, passive: true },
      );
    function userActive(): boolean {
      const recent = Date.now() - lastGesture < GESTURE_MS;
      const ua = (navigator as Navigator & { userActivation?: { isActive: boolean; hasBeenActive: boolean } }).userActivation;
      return ua ? ua.isActive || (ua.hasBeenActive && recent) : recent;
    }

    chrome.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
      if (sender.id !== chrome.runtime.id || !isContentCommand(raw)) return;
      const msg = raw;
      switch (msg.t) {
        case "probe":
          reply({
            hasLogin: passwordFields().length > 0 || !!lonelyUsernameField() || !!otpField(),
            focused: loginFocused(),
          } satisfies ProbeResult);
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
          // Only right after the user's own gesture; otherwise the toolbar badge is the offer.
          if (window === window.top && inlineMenu && userActive() && !ui.isOpen("save")) void ui.openMenu(undefined, "save", false);
          return;
      }
    });

    // ---- inline icon: shown on the focused login / sign-up / OTP / card / address field
    const target = (e: Event) => (e.composedPath()[0] ?? e.target) as Element | null;
    document.addEventListener(
      "focusin",
      (e) => {
        if (!inlineMenu || !inlineHere || !e.isTrusted) return;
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
    //
    // A page could otherwise test password guesses: write a guess into the field, submit it
    // from script, and see whether a save prompt appears (it does not when the guess is the
    // stored password). So a submission is reported only when the event is trusted, comes with
    // a fresh user gesture, and the password is the one the user typed (or PaoPass filled);
    // the background also limits reports per tab.
    document.addEventListener(
      "input",
      (e) => {
        if (e.isTrusted) noteUserInput(target(e));
      },
      true,
    );
    let last = "";
    const report = (e: Event, pw?: HTMLInputElement) => {
      if (!e.isTrusted || !userActive()) return;
      const c = capture(pw);
      if (!c || !typedByUser(c.field)) return;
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
        if (pw) report(e, pw);
      },
      true,
    );
    // SPA logins: Enter in a password field, or clicking a button near one.
    document.addEventListener(
      "keydown",
      (e) => {
        const el = target(e);
        if (e.key === "Enter" && el instanceof HTMLInputElement && el.type === "password") report(e, el);
      },
      true,
    );
    document.addEventListener(
      "click",
      (e) => {
        if (!e.isTrusted) return;
        const b = target(e)?.closest?.("button, input[type=submit], [role=button]");
        if (!b) return;
        const scope = (b as HTMLButtonElement).form ?? b.closest("form") ?? document;
        const pw = passwordFields(scope)[0];
        if (pw?.value) report(e, pw);
      },
      true,
    );
  },
});
