/**
 * Bot check (Cloudflare Turnstile) for sign-in, sign-up, recovery and opening a Send.
 *
 * Turnstile's script must never run in the vault's origin (it would see the master password), so
 * the widget lives on the instance's challenge page, a separate origin, shown in an iframe
 * (ChallengeDialog). The vault only frames the origin it was built for (`virtual:challenge`, also
 * the only `frame-src` its CSP allows), whatever the server asks for.
 */
import challengeOrigin from "virtual:challenge";
import type { ChallengeRequest } from "@paopass/core";

/** The person closed the bot check. */
export class ChallengeCancelled extends Error {
  constructor() {
    super("bot check cancelled");
    this.name = "ChallengeCancelled";
  }
}

/** The server asks for a bot check on an origin this web vault was not built to frame. */
export class ChallengeUnavailable extends Error {
  constructor(readonly origin: string) {
    super("bot check not available in this web vault");
    this.name = "ChallengeUnavailable";
  }
}

interface Pending extends ChallengeRequest {
  resolve: (token: string) => void;
  reject: (e: Error) => void;
}

/** The check being shown, if any (rendered by ChallengeHost). */
export const challenge = $state<{ pending: Pending | null }>({ pending: null });

/** Platform.challenge for the web vault: shows the dialog and resolves with the token. */
export function solveChallenge(req: ChallengeRequest): Promise<string> {
  if (!challengeOrigin || req.origin !== challengeOrigin) return Promise.reject(new ChallengeUnavailable(req.origin));
  challenge.pending?.reject(new ChallengeCancelled());
  return new Promise((resolve, reject) => {
    challenge.pending = {
      origin: req.origin,
      action: req.action,
      resolve: (token) => {
        challenge.pending = null;
        resolve(token);
      },
      reject: (e) => {
        challenge.pending = null;
        reject(e);
      },
    };
  });
}
