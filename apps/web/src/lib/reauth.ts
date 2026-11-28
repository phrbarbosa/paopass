import { promptValue, showToast } from "@paopass/ui";
import { friendlyError } from "./errors.ts";
import { t } from "./i18n.svelte.ts";

/**
 * Sensitive actions require the master password again (step-up re-authentication on the server,
 * valid a few minutes). Asks for it in a dialog and runs `fn` with it.
 * Returns the result, or undefined if cancelled or failed (the error is shown as a toast).
 */
export async function withMasterPassword<T>(
  o: { title: string; message?: string; confirmLabel?: string; danger?: boolean; ok?: string },
  fn: (password: string) => Promise<T>,
): Promise<T | undefined> {
  const pw = await promptValue({
    title: o.title,
    message: o.message ?? t("Confirm with your master password to continue."),
    confirmLabel: o.confirmLabel ?? t("Confirm"),
    danger: o.danger,
    input: { label: t("Master password"), type: "password", autocomplete: "current-password" },
  });
  if (!pw) return undefined;
  try {
    const r = await fn(pw);
    if (o.ok) showToast(o.ok, { kind: "success" });
    return r;
  } catch (e) {
    showToast(friendlyError(e), { kind: "error" });
    return undefined;
  }
}
