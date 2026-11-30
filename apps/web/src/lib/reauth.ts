import type { Session } from "@paopass/core";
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

/**
 * A device setup code (PPS1-…: this server, the e-mail and the Secret Key, never the master
 * password), after the master password again. Settings → Security → Add a device and the
 * Install the extension page both use it.
 */
export async function revealSetupCode(s: Session): Promise<string | undefined> {
  const ok = await withMasterPassword({ title: t("Show the setup code?"), message: t("setup.showExplain") }, (pw) =>
    s.reauthenticate(pw).then(() => true),
  );
  return ok ? s.setupCode() : undefined;
}
