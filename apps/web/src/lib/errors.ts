import { ApiError, SecretKeyFormatError } from "@paopass/core";
import { showToast } from "@paopass/ui";
import { ChallengeCancelled, ChallengeUnavailable } from "./challenge.svelte.ts";
import { t, tn } from "./i18n.svelte.ts";

/** Turn any error into a sentence a non-technical person can act on. */
export function friendlyError(e: unknown): string {
  if (e instanceof SecretKeyFormatError)
    return e.reason === "checksum"
      ? t("That Secret Key has a typo. Check each group against your Emergency Kit.")
      : t("That doesn't look like a Secret Key. It starts with PP1- and has 6 groups.");
  if (e instanceof ChallengeCancelled) return t("The security check was cancelled. Try again when you're ready.");
  if (e instanceof ChallengeUnavailable)
    return t("This server asks for a security check that this web vault can't show. Tell the person who runs the server.");
  if (e instanceof ApiError) {
    const m = e.message.toLowerCase();
    if (e.code === "challenge_failed") return t("The security check didn't pass. Please try again.");
    if (e.code === "challenge_unavailable") return t("The security check can't be verified right now. Try again in a moment.");
    if (e.code === "challenge_required") return t("Complete the security check to continue.");
    if (e.code === "rate_limited") return t("Too many attempts. Wait a few minutes and try again.");
    if (e.code === "invalid_pin")
      return e.body.reason === "obvious" ? t("That PIN is too easy to guess. Avoid repeated digits and runs.") : t("The PIN has 6 digits.");
    if (e.code === "pin_wrong") return tn(Number(e.body.attemptsLeft), "Wrong PIN. {n} attempt left.", "Wrong PIN. {n} attempts left.");
    if (e.code === "pin_unavailable")
      return e.body.erased
        ? t("Too many wrong PINs, so the PIN was erased. Unlock with the master password.")
        : t("The PIN no longer works on this device. Unlock with the master password.");
    if (e.code === "pin_mismatch") return t("The server's answer doesn't match this device. Unlock with the master password.");
    if (e.code === "twofa_reseal_needed")
      return t(
        "Your one-time code can't be checked after a server key change. Use a recovery code or a security key, then turn two-factor on again.",
      );
    if (m.includes("expired ticket") || m.includes("invalid ticket"))
      return t("The sign-in took too long or was interrupted. Please start again.");
    if (e.code === "session_lost") return t("Your session ended. Sign in again.");
    if (m.includes("invalid credentials")) return t("E-mail, master password or Secret Key is incorrect.");
    if (m.includes("invalid code") || m.includes("two-factor")) return t("That code didn't work. Try the newest code from your app.");
    if (m.includes("invite")) return t("This invite is invalid, expired or was already used. Ask for a new one.");
    if (m.includes("bootstrap")) return t("The setup token is wrong, or this server already has an owner.");
    if (m.includes("quota")) return t("You've reached your storage limit.");
    if (e.code === "payload_too_large") return t("That file is too large.");
    if (e.code === "conflict") return t("This changed on another device. Your view was refreshed; please try again.");
    if (e.code === "vault_unverified") return t("Compare safety numbers with the person who shared this vault before saving in it.");
    if (e.code === "forbidden") return t("You don't have permission to do that.");
    if (e.code === "not_found") return t("It no longer exists. It may have been deleted on another device.");
    if (e.code === "unauthorized") return t("Please confirm your master password and try again.");
    if (e.status >= 500) return t("The server had a problem. Try again in a moment.");
    return e.message;
  }
  if (e instanceof TypeError && /fetch|network/i.test(e.message)) return t("Can't reach the server. Check your connection.");
  if (e instanceof DOMException && e.name === "NotAllowedError") return t("The browser blocked this action.");
  return e instanceof Error ? e.message : String(e);
}

/**
 * Run a user action: shows a success toast (optional) or a friendly error toast. Never lets an
 * action fail silently.
 */
export async function run<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (ok) showToast(ok, { kind: "success" });
    return r;
  } catch (e) {
    showToast(friendlyError(e), { kind: "error" });
    return undefined;
  }
}

/** Like run(), for actions without a result: resolves true on success, false on error. */
export async function attempt(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
  try {
    await fn();
    if (ok) showToast(ok, { kind: "success" });
    return true;
  } catch (e) {
    showToast(friendlyError(e), { kind: "error" });
    return false;
  }
}
