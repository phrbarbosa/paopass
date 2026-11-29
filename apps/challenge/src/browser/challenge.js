// Runs in the challenge page (its own origin, never in the vault's). Renders the Turnstile widget
// and hands the token to the page that framed this one, and to nobody else: every message is
// posted with the validated parent origin as targetOrigin, so the browser drops it if the frame
// was embedded by anyone else. The server already validated the parameters (data-* attributes).
(function () {
  "use strict";
  const widget = document.getElementById("widget");
  const status = document.getElementById("status");
  const d = widget ? widget.dataset : {};
  const parentOk = typeof d.parent === "string" && /^(https?:\/\/[^/?#\s]+|(chrome|moz)-extension:\/\/[a-z0-9-]+)$/.test(d.parent);
  const say = (text, error) => {
    if (!status) return;
    status.textContent = text;
    status.className = error ? "error" : "";
  };
  // Opened directly (not framed), or framed with a parent we can't name: post nothing.
  if (!widget || !parentOk || window.parent === window) {
    say(d.invalid || "", true);
    return;
  }
  const post = (msg) => window.parent.postMessage(msg, d.parent);
  const turnstile = window.turnstile;
  if (!turnstile) {
    say(d.failed || "", true);
    post({ type: "paopass-challenge-error", code: "script-unavailable" });
    return;
  }
  turnstile.render(widget, {
    sitekey: d.sitekey,
    action: d.action,
    theme: d.theme,
    language: d.lang,
    "refresh-expired": "auto",
    "response-field": false,
    callback(token) {
      say(d.done || "", false);
      post({ type: "paopass-challenge", token });
    },
    "error-callback"(code) {
      say(d.failed || "", true);
      post({ type: "paopass-challenge-error", code: String(code || "unknown").slice(0, 32) });
      return true;
    },
    "expired-callback"() {
      say(d.expired || "", false);
      post({ type: "paopass-challenge-expired" });
    },
    "timeout-callback"() {
      say(d.failed || "", true);
      post({ type: "paopass-challenge-error", code: "timeout" });
    },
  });
})();
