/** DOM helpers for login form detection and filling. Pure functions over `document`. */

const USER_HINT = /user|login|email|e-mail|account|conta|usu[aá]rio|identifier|nick/i;
const OTP_HINT = /otp|one.?time|2fa|totp|mfa|verification|token|c[oó]digo/i;

export function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected || el.hidden) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(el);
  return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
}

function inputs(root: ParentNode = document): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>("input")].filter((i) => !i.disabled && !i.readOnly && isVisible(i));
}

export function passwordFields(root: ParentNode = document): HTMLInputElement[] {
  return inputs(root).filter((i) => i.type === "password");
}

/** The text/email field that most plausibly holds the username for a password field. */
export function usernameFieldFor(pw: HTMLInputElement): HTMLInputElement | undefined {
  const scope = pw.form ?? document;
  const all = inputs(scope);
  const idx = all.indexOf(pw);
  const candidates = all.slice(0, idx < 0 ? all.length : idx).filter((i) => ["text", "email", "tel", ""].includes(i.type));
  const hinted = candidates.filter(
    (i) => i.autocomplete === "username" || USER_HINT.test(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute("aria-label") ?? ""}`),
  );
  return (hinted.length ? hinted : candidates).at(-1);
}

/** Username-only step of multi-page logins (no password field visible yet). */
export function lonelyUsernameField(): HTMLInputElement | undefined {
  return inputs().find(
    (i) => i.autocomplete === "username" || (["email", "text"].includes(i.type) && USER_HINT.test(`${i.name} ${i.id} ${i.autocomplete}`)),
  );
}

export function otpField(): HTMLInputElement | undefined {
  return inputs().find(
    (i) =>
      i.autocomplete === "one-time-code" ||
      (i.type !== "password" && OTP_HINT.test(`${i.name} ${i.id} ${i.placeholder} ${i.autocomplete}`)),
  );
}

/** Set a value the way frameworks (React, Vue, Angular) notice. */
export function setValue(el: HTMLInputElement, value: string) {
  el.focus();
  // Native setter so React/Vue-controlled inputs see the change.
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with an explicit receiver
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  Reflect.apply(setter, el, [value]);
  el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: value }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
}

export interface Captured {
  username: string;
  password: string;
}

/** Credentials currently typed in the form that contains `pw` (or the page). */
export function capture(pw: HTMLInputElement | undefined = passwordFields()[0]): Captured | undefined {
  if (!pw || !pw.value) return undefined;
  // On sign-up / change-password forms the last password field is the new one.
  const pws = passwordFields(pw.form ?? document);
  const password = (pws.length > 1 ? pws.at(-1)! : pw).value;
  return { username: usernameFieldFor(pws[0] ?? pw)?.value.trim() ?? "", password };
}
