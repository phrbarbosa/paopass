/**
 * "PPS1-…" device setup codes (Settings → Security → Add a device in the web vault) pasted into
 * the popup: they carry the server, the e-mail and the Secret Key, never the master password.
 */
import { parseSetupCode, type SetupCode } from "@paopass/core";
import type { Key } from "./i18n.ts";

export type SetupCodeRead = { code: SetupCode } | { error: Key; host?: string } | null;

/**
 * Null when the text is not a setup code (a plain address or Secret Key). With `baseUrl`, a
 * code for another server is refused: the popup never switches servers silently.
 */
export function readSetupCode(text: string, baseUrl?: string): SetupCodeRead {
  if (text.trimStart().slice(0, 5).toLowerCase() !== "pps1-") return null;
  let code: SetupCode;
  try {
    code = parseSetupCode(text);
  } catch {
    return { error: "setupCode.invalid" };
  }
  if (baseUrl && new URL(code.origin).host !== new URL(baseUrl).host)
    return { error: "setupCode.otherServer", host: new URL(code.origin).host };
  return { code };
}
