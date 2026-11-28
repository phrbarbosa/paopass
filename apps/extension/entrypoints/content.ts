/**
 * Content script: fills on explicit request and notices submitted credentials.
 * It never fills on page load (that would let an injected invisible form harvest secrets),
 * and it refuses fill commands meant for a different origin.
 */
import type { ContentCommand, ContentRequest } from "../lib/messages.ts";
import { capture, lonelyUsernameField, otpField, passwordFields, setValue, usernameFieldFor } from "../lib/forms.ts";

export default defineContentScript({
  matches: ["http://*/*", "https://*/*"],
  allFrames: true,
  runAt: "document_idle",
  main() {
    chrome.runtime.onMessage.addListener((msg: ContentCommand, sender, reply) => {
      if (sender.id !== chrome.runtime.id) return;
      if (msg.t === "probe") {
        reply({ hasLogin: passwordFields().length > 0 || !!lonelyUsernameField() });
        return;
      }
      if (msg.t !== "fill" || msg.expectedOrigin !== location.origin) return;
      const pw = passwordFields()[0];
      const user = pw ? usernameFieldFor(pw) : lonelyUsernameField();
      if (user && msg.username) setValue(user, msg.username);
      if (pw && msg.password) setValue(pw, msg.password);
      const otp = otpField();
      if (!pw && otp && msg.totp) setValue(otp, msg.totp);
      reply({ filled: !!(user || pw || otp) });
    });

    let last = "";
    const report = (pw?: HTMLInputElement) => {
      const c = capture(pw);
      if (!c) return;
      const key = `${c.username}\u0000${c.password}`;
      if (key === last) return;
      last = key;
      const m: ContentRequest = { t: "submitted", url: location.href, ...c };
      chrome.runtime.sendMessage(m).catch(() => {});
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
        if (e.key === "Enter" && (e.target as HTMLInputElement)?.type === "password") report(e.target as HTMLInputElement);
      },
      true,
    );
    document.addEventListener(
      "click",
      (e) => {
        const b = (e.target as HTMLElement)?.closest?.("button, input[type=submit], [role=button]");
        if (!b) return;
        const scope = (b as HTMLButtonElement).form ?? b.closest("form") ?? document;
        const pw = passwordFields(scope)[0];
        if (pw?.value) report(pw);
      },
      true,
    );
  },
});
