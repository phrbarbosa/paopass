/**
 * DOM helpers for form detection and filling (content script).
 *
 * Two levels of visibility:
 *  - `isRendered`: cheap, used to detect forms and capture submitted credentials;
 *  - `isFillable`: strict, checked on every field right before a secret is written to it, so an
 *    invisible field (transparent, clipped, off-screen, covered by another element) can never
 *    harvest a credential, card or address.
 */
import { CARD_KEYS, IDENTITY_KEYS, fieldKey, isEmailField, menuKind, type FieldInfo, type FieldKey, type MenuKind } from "./fields.ts";
import {
  MIN_OPACITY,
  NEAR_PX,
  clipPathHides,
  clipRect,
  effectiveOpacity,
  filterHides,
  gap,
  mostlyVisible,
  outsideDocument,
  rect,
  sameColorAsBackground,
  samplePoints,
  textHidden,
  uncovered,
  type Rect,
} from "./geometry.ts";
import type { FillValues } from "./messages.ts";

type Field = HTMLInputElement | HTMLSelectElement;

export function isRendered(el: HTMLElement): boolean {
  if (!el.isConnected || el.hidden) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(el);
  return s.visibility === "visible" && s.display !== "none" && Number(s.opacity) > 0.05;
}

function toRect(r: DOMRect): Rect {
  return rect(r.left, r.top, r.width, r.height);
}

/** The element and its ancestors, crossing shadow-root boundaries. */
function* ancestry(el: Element): Generator<Element> {
  let n: Element | null = el;
  while (n) {
    yield n;
    n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host || null);
  }
}

const CLIPS = new Set(["hidden", "clip", "scroll", "auto"]);

/** Elements other than the field that may legitimately sit on top of it (our own UI). */
let ignoredHosts: readonly Element[] = [];
export function setIgnoredHosts(hosts: readonly Element[]) {
  ignoredHosts = hosts;
}

function hits(hit: Element | null, el: HTMLElement): boolean {
  if (!hit) return false;
  if (hit === el || el.contains(hit)) return true;
  if (ignoredHosts.includes(hit)) return true;
  const labels = (el as HTMLInputElement).labels;
  return !!labels && [...labels].some((l) => l === hit || l.contains(hit));
}

/**
 * Strict check: may a secret be written into this field right now?
 *
 * `scroll`: scroll a field that is on the page but outside the viewport into view, then check
 * it there. `planning`: a field outside the viewport passes on its styles and size alone (it is
 * fully checked, hit tests included, when the value is actually written).
 */
export function isFillable(el: HTMLElement, opts: { scroll?: boolean; planning?: boolean } = {}): boolean {
  if (!isRendered(el)) return false;
  if (typeof el.checkVisibility === "function" && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const doc = el.ownerDocument;
  const win = doc.defaultView ?? window;
  const chain = [...ancestry(el)];
  const styles = chain.map((n) => getComputedStyle(n));
  if (effectiveOpacity(styles) < MIN_OPACITY) return false;
  if (styles.some((s) => s.visibility !== "visible" && s.visibility !== "")) return false;
  if (styles.some((s) => clipPathHides(s.clipPath) || filterHides(s.filter || ""))) return false;
  // Legacy `clip: rect(...)` only applies to absolutely positioned boxes (the "sr-only" trick).
  if (styles.some((s) => s.clip && s.clip !== "auto" && (s.position === "absolute" || s.position === "fixed"))) return false;
  const own = styles[0]!;
  const textColor = own.getPropertyValue("-webkit-text-fill-color") || own.color;
  const text = { color: own.color, textFillColor: textColor, fontSize: own.fontSize, textIndent: own.textIndent };
  if (textHidden(text, el.getBoundingClientRect().width)) return false;
  if (sameColorAsBackground(textColor, styles)) return false;

  const measure = () => {
    const full = toRect(el.getBoundingClientRect());
    const clips = chain
      .slice(1)
      .filter((_, i) => CLIPS.has(styles[i + 1]!.overflowX) || CLIPS.has(styles[i + 1]!.overflowY))
      .map((n) => toRect(n.getBoundingClientRect()));
    const visible = clipRect(full, clips);
    const viewport = rect(0, 0, win.innerWidth, win.innerHeight);
    return { full, visible, inView: visible && clipRect(visible, [viewport]) };
  };
  let m = measure();
  const root = doc.documentElement;
  if (outsideDocument(m.full, { x: win.scrollX, y: win.scrollY }, { width: root.scrollWidth, height: root.scrollHeight })) return false;
  if (!mostlyVisible(m.full, m.visible)) return false;
  if (!mostlyVisible(m.visible!, m.inView) && opts.planning) return true;
  if (!mostlyVisible(m.visible!, m.inView) && opts.scroll) {
    el.scrollIntoView({ block: "center", inline: "nearest" });
    m = measure();
  }
  if (!m.visible || !mostlyVisible(m.visible, m.inView)) return false;
  const hitRoot = el.getRootNode() as Document | ShadowRoot;
  return uncovered(samplePoints(m.inView!).map(([x, y]) => hits(hitRoot.elementFromPoint(x, y), el)));
}

function fields(root: ParentNode = document): Field[] {
  return [...root.querySelectorAll<Field>("input, select")].filter(
    (i) => !i.disabled && !(i as HTMLInputElement).readOnly && isRendered(i),
  );
}

function inputs(root: ParentNode = document): HTMLInputElement[] {
  return fields(root).filter((f): f is HTMLInputElement => f instanceof HTMLInputElement);
}

export function fieldInfo(el: Field): FieldInfo {
  const label = [...((el as HTMLInputElement).labels ?? [])].map((l) => l.textContent ?? "").join(" ");
  return {
    type: el instanceof HTMLSelectElement ? "select" : el.type,
    autocomplete: el.getAttribute("autocomplete") ?? "",
    name: el.name ?? "",
    id: el.id ?? "",
    placeholder: el.getAttribute("placeholder") ?? "",
    label: `${label} ${el.getAttribute("aria-label") ?? ""}`.slice(0, 200),
  };
}

export function keyOf(el: Field): FieldKey | undefined {
  return fieldKey(fieldInfo(el));
}

/** The form, or the nearest container that looks like one, for a field. */
export function scopeOf(el: Element): ParentNode {
  return (el as HTMLInputElement).form ?? el.closest("form, [role=form], dialog") ?? document;
}

export function passwordFields(root: ParentNode = document): HTMLInputElement[] {
  return inputs(root).filter((i) => i.type === "password");
}

/** Which inline menu (if any) a focused field should get. */
export function menuFor(el: Element): { kind: MenuKind; email: boolean } | undefined {
  if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly || !isRendered(el)) return undefined;
  const scope = scopeOf(el);
  const pws = passwordFields(scope);
  const kind = menuKind(
    fieldInfo(el),
    pws.length,
    pws.some((p) => keyOf(p) === "new-password"),
  );
  // A lone text field outside any login form is not a username field.
  if (kind === "login" && el.type !== "password" && !pws.length && keyOf(el) !== "username" && !isEmailField(fieldInfo(el)))
    return undefined;
  return kind ? { kind, email: isEmailField(fieldInfo(el)) } : undefined;
}

/** The text/email field that most plausibly holds the username for a password field. */
export function usernameFieldFor(pw: HTMLInputElement): HTMLInputElement | undefined {
  const all = inputs(scopeOf(pw));
  const idx = all.indexOf(pw);
  const candidates = all.slice(0, idx < 0 ? all.length : idx).filter((i) => ["text", "email", "tel", ""].includes(i.type));
  const hinted = candidates.filter((i) => {
    const k = keyOf(i);
    return k === "username" || k === "email";
  });
  return (hinted.length ? hinted : candidates).at(-1);
}

/** Username-only step of multi-page logins (no password field visible yet). */
export function lonelyUsernameField(root: ParentNode = document): HTMLInputElement | undefined {
  return inputs(root).find((i) => {
    const k = keyOf(i);
    return (k === "username" || k === "email") && ["email", "text", ""].includes(i.type);
  });
}

export function otpField(root: ParentNode = document): HTMLInputElement | undefined {
  return inputs(root).find((i) => i.type !== "password" && keyOf(i) === "one-time-code");
}

/**
 * The value each password field last had after a trusted `input` event (the user typing,
 * pasting, or the browser's own autofill) or after PaoPass filled it. A submitted password is
 * reported for saving only if it is still that value: a page script that writes a guess into
 * the field and submits it cannot learn from the save prompt whether the guess is the stored
 * password.
 */
const userValues = new WeakMap<HTMLInputElement, string>();

export function noteUserInput(el: EventTarget | null) {
  if (el instanceof HTMLInputElement && el.type === "password") userValues.set(el, el.value);
}

export function typedByUser(el: HTMLInputElement): boolean {
  return userValues.get(el) === el.value;
}

/** Set a value the way frameworks (React, Vue, Angular) notice. */
export function setValue(el: Field, value: string) {
  el.focus();
  if (el instanceof HTMLSelectElement) {
    const want = value.toLowerCase();
    const opt =
      [...el.options].find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want) ??
      [...el.options].find((o) => /^\d+$/.test(want) && Number(o.value) === Number(want));
    if (!opt) return;
    el.value = opt.value;
  } else {
    // Native setter so React/Vue-controlled inputs see the change.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with an explicit receiver
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    Reflect.apply(setter, el, [value]);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: value }));
    noteUserInput(el);
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
}

function put(el: Field | undefined, value: string | undefined): boolean {
  if (!el || !value || !isFillable(el, { scroll: true })) return false;
  setValue(el, value);
  return true;
}

/** Fill a login form: the one containing `anchor`, else the first visible one. */
export function fillLogin(values: FillValues, anchor?: Element): boolean {
  const scope = anchor ? scopeOf(anchor) : document;
  const pw = (anchor instanceof HTMLInputElement && anchor.type === "password" ? anchor : undefined) ?? passwordFields(scope)[0];
  const user = pw ? usernameFieldFor(pw) : lonelyUsernameField(scope);
  let filled = put(user, values.username);
  filled = put(pw, values["current-password"]) || filled;
  if (!pw) filled = put(otpField(scope), values["one-time-code"]) || filled;
  return filled;
}

/** Fill a one-time-code field. */
export function fillOtp(code: string | undefined, anchor?: Element): boolean {
  const el =
    anchor instanceof HTMLInputElement && keyOf(anchor) === "one-time-code" ? anchor : otpField(anchor ? scopeOf(anchor) : document);
  return put(el, code);
}

/** Sign-up / change-password: the new password and its confirmation. */
export function fillNewPassword(password: string | undefined, anchor?: Element): boolean {
  const pws = passwordFields(anchor ? scopeOf(anchor) : document);
  // With three fields (current + new + confirm) leave the current one alone.
  const targets = pws.length >= 3 ? pws.filter((p) => keyOf(p) !== "current-password").slice(-2) : pws;
  let filled = false;
  for (const p of targets) filled = put(p, password) || filled;
  return filled;
}

/** Fill an e-mail field (e.g. with a new alias). */
export function fillEmail(address: string | undefined, anchor?: Element): boolean {
  const el = anchor instanceof HTMLInputElement && isEmailField(fieldInfo(anchor)) ? anchor : undefined;
  return put(el ?? inputs(anchor ? scopeOf(anchor) : document).find((i) => isEmailField(fieldInfo(i))), address);
}

/** Field keys a card or identity fill may write (e-mail included: identities carry one). */
const PLAN_KEYS: ReadonlySet<FieldKey> = new Set<FieldKey>([...CARD_KEYS, ...IDENTITY_KEYS, "email"]);

export interface FillPlan {
  fields: Field[];
  /** Distinct keys of `fields`, in page order: shown in the menu as "Fills: …". */
  keys: FieldKey[];
}

/**
 * Card / identity: the fields a fill may touch, decided when the user opens the menu on
 * `anchor`. Only fields of the same form (or form-like container) that are visible and lie
 * within NEAR_PX of the anchor qualify, so a form cannot collect a phone number, address or
 * card number through fields the user never sees; the menu lists the keys before the user
 * picks an item, and the fill writes nothing outside the plan.
 */
export function planByKey(anchor: HTMLElement): FillPlan {
  const a = toRect(anchor.getBoundingClientRect());
  const out = fields(scopeOf(anchor)).filter((f) => {
    const k = keyOf(f);
    return !!k && PLAN_KEYS.has(k) && gap(a, toRect(f.getBoundingClientRect())) <= NEAR_PX && isFillable(f, { planning: true });
  });
  return { fields: out, keys: [...new Set(out.map((f) => keyOf(f)!))] };
}

/** Card / identity: write the values we have into the planned fields (each re-checked). */
export function fillByKey(values: FillValues, plan: readonly Field[]): boolean {
  let filled = false;
  for (const f of plan) {
    if (!f.isConnected) continue;
    const k = keyOf(f);
    let v = k && values[k];
    if (!v) continue;
    if (k === "cc-exp-year" && v.length === 4 && shortYear(f)) v = v.slice(2);
    filled = put(f, v) || filled;
  }
  return filled;
}

function shortYear(f: Field): boolean {
  if (f instanceof HTMLSelectElement)
    return [...f.options].some((o) => /^\d{2}$/.test(o.value)) && ![...f.options].some((o) => /^\d{4}$/.test(o.value));
  return f.maxLength > 0 && f.maxLength <= 2;
}

export interface Captured {
  username: string;
  password: string;
  /** The field the password was read from. */
  field: HTMLInputElement;
}

/** Credentials currently typed in the form that contains `pw` (or the page). */
export function capture(pw: HTMLInputElement | undefined = passwordFields()[0]): Captured | undefined {
  if (!pw || !pw.value) return undefined;
  // On sign-up / change-password forms the last password field is the new one.
  const pws = passwordFields(scopeOf(pw));
  const field = pws.length > 1 ? pws.at(-1)! : pw;
  return { username: usernameFieldFor(pws[0] ?? pw)?.value.trim() ?? "", password: field.value, field };
}
