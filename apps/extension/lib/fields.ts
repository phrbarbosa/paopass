/**
 * Field classification from plain attributes (no DOM access, unit-tested). The content script
 * reads the attributes of an <input> and asks which value PaoPass could put there.
 */

/** Card fields, by HTML autocomplete token. */
export const CARD_KEYS = ["cc-name", "cc-number", "cc-exp", "cc-exp-month", "cc-exp-year", "cc-csc", "cc-type"] as const;
/** Identity/address fields, by HTML autocomplete token. */
export const IDENTITY_KEYS = [
  "name",
  "given-name",
  "additional-name",
  "family-name",
  "organization",
  "street-address",
  "address-line1",
  "address-line2",
  "address-level2",
  "address-level1",
  "postal-code",
  "country-name",
  "tel",
  "bday",
] as const;
export const LOGIN_KEYS = ["username", "email", "current-password", "new-password", "one-time-code"] as const;

export type CardKey = (typeof CARD_KEYS)[number];
export type IdentityKey = (typeof IDENTITY_KEYS)[number];
export type FieldKey = CardKey | IdentityKey | (typeof LOGIN_KEYS)[number];
export const FIELD_KEYS: readonly FieldKey[] = [...LOGIN_KEYS, ...CARD_KEYS, ...IDENTITY_KEYS];

/** What the inline menu offers for a field. */
export type MenuKind = "login" | "signup" | "otp" | "card" | "identity";
export const MENU_KINDS: readonly MenuKind[] = ["login", "signup", "otp", "card", "identity"];

export interface FieldInfo {
  type: string;
  autocomplete: string;
  name: string;
  id: string;
  placeholder: string;
  label: string;
}

const USER_HINT = /user|login|e-?mail|account|conta|usu[aá]rio|identifier|nick/i;
const EMAIL_HINT = /e-?mail/i;
const OTP_HINT = /otp|one.?time|2fa|totp|mfa|verification|auth.?code|c[oó]digo/i;
const CONFIRM_HINT = /confirm|repeat|again|retype|verify|repita|confirme|novamente/i;
const NEW_PW_HINT = /new|nova|novo|create|criar|sign.?up|register|cadastr/i;

/** Hints that identify card/address fields when the site does not set autocomplete. */
const NAME_HINTS: [RegExp, FieldKey][] = [
  [/card.?number|cc.?num|n[uú]mero.?d?o?.?cart[aã]o|cardnumber/i, "cc-number"],
  [/cvv|cvc|csc|security.?code|c[oó]d(igo)?.{0,4}seg/i, "cc-csc"],
  [/name.?on.?card|card.?holder|cc.?name|titular|nome.?(no|do).?cart/i, "cc-name"],
  [/exp.*(month|mm)\b|validade.*m[eê]s/i, "cc-exp-month"],
  [/exp.*(year|yy)\b|validade.*ano/i, "cc-exp-year"],
  [/expir|exp.?date|validade|mm.?\/.?yy/i, "cc-exp"],
  [/zip|postal|cep\b/i, "postal-code"],
  [/address.?(line)?.?2|complemento/i, "address-line2"],
  [/address|street|endere[cç]o|logradouro/i, "address-line1"],
  [/city|cidade|munic/i, "address-level2"],
  [/state|province|estado|\buf\b/i, "address-level1"],
  [/country|pa[ií]s/i, "country-name"],
  [/first.?name|given.?name|primeiro.?nome/i, "given-name"],
  [/last.?name|surname|family.?name|sobrenome/i, "family-name"],
  [/full.?name|nome.?completo|^name$|^nome$/i, "name"],
  [/phone|tel|celular|telefone/i, "tel"],
  [/company|organi[sz]ation|empresa/i, "organization"],
];

function tokens(autocomplete: string): string[] {
  return autocomplete.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The autocomplete key a field asks for, from its attributes; undefined if unknown. */
export function fieldKey(f: FieldInfo): FieldKey | undefined {
  const type = f.type.toLowerCase();
  if (["hidden", "submit", "button", "checkbox", "radio", "file", "image", "reset", "range", "color"].includes(type)) return undefined;
  const ac = tokens(f.autocomplete);
  for (const k of FIELD_KEYS) if (ac.includes(k)) return k;
  if (ac.includes("address-line3")) return "address-line2";
  if (ac.includes("country")) return "country-name";
  if (ac.includes("tel-national")) return "tel";
  const text = `${f.name} ${f.id} ${f.placeholder} ${f.label}`;
  if (type === "password") return NEW_PW_HINT.test(text) || CONFIRM_HINT.test(text) ? "new-password" : "current-password";
  const hinted = NAME_HINTS.find(([re]) => re.test(text))?.[1];
  if (hinted && (CARD_KEYS as readonly string[]).includes(hinted)) return hinted;
  if (OTP_HINT.test(text) && !USER_HINT.test(text)) return "one-time-code";
  if (type === "email" || EMAIL_HINT.test(text)) return "email";
  if (USER_HINT.test(text)) return "username";
  if (type === "tel") return "tel";
  return hinted;
}

/** True for fields where an e-mail address goes (offers "Create alias"). */
export function isEmailField(f: FieldInfo): boolean {
  return f.type.toLowerCase() === "email" || tokens(f.autocomplete).includes("email") || EMAIL_HINT.test(`${f.name} ${f.id}`);
}

/**
 * Which inline menu a field gets. `passwordsInForm` counts the visible password fields of its
 * form; two or more (password + confirmation) means sign-up or change-password.
 */
export function menuKind(f: FieldInfo, passwordsInForm: number, formHasNewPassword: boolean): MenuKind | undefined {
  const k = fieldKey(f);
  if (!k) return undefined;
  if (k === "new-password") return "signup";
  if (k === "current-password") return passwordsInForm >= 2 || formHasNewPassword ? "signup" : "login";
  if (k === "username" || k === "email") return formHasNewPassword && passwordsInForm >= 2 ? "signup" : "login";
  if (k === "one-time-code") return "otp";
  if ((CARD_KEYS as readonly string[]).includes(k)) return "card";
  return "identity";
}

/** A card's expiry in the shapes forms ask for. */
export function cardExpiry(month: string | undefined, year: string | undefined): { mm: string; yy: string; yyyy: string } | undefined {
  const m = Number(month);
  const yRaw = String(year ?? "").trim();
  if (!Number.isInteger(m) || m < 1 || m > 12 || !/^(\d{2}|\d{4})$/.test(yRaw)) return undefined;
  const yyyy = yRaw.length === 2 ? `20${yRaw}` : yRaw;
  return { mm: String(m).padStart(2, "0"), yy: yyyy.slice(2), yyyy };
}
