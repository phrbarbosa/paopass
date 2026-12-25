import { parseTotp, totp, type TotpParams } from "@paopass/core";

/**
 * One-time codes for many setups at once (the authenticator screen): each setup is parsed once
 * and its code recomputed only when its time step changes. Not reactive on purpose: the screen
 * copies what it needs into its own state every second.
 */
export class CodeCache {
  private parsed = new Map<string, TotpParams | null>();
  private codes = new Map<string, { step: number; code: string }>();

  params(uri: string): TotpParams | null {
    if (!this.parsed.has(uri)) {
      try {
        this.parsed.set(uri, parseTotp(uri));
      } catch {
        this.parsed.set(uri, null);
      }
    }
    return this.parsed.get(uri)!;
  }

  /** The current code, or "" for an invalid setup. */
  async code(uri: string, now: number): Promise<string> {
    const p = this.params(uri);
    if (!p) return "";
    const step = Math.floor(now / 1000 / p.period);
    const hit = this.codes.get(uri);
    if (hit?.step === step) return hit.code;
    const code = (await totp(p, now)).code;
    this.codes.set(uri, { step, code });
    return code;
  }
}
