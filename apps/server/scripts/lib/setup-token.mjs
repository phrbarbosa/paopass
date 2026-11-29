// The one-time setup token (secret BOOTSTRAP_TOKEN) that creates the owner account, and the
// file in your home folder that keeps it until you have signed up. Shared by setup.mjs and
// bootstrap.mjs.
import { randomBytes } from "node:crypto";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** 24 base64url characters (144 random bits). */
export const newSetupToken = () => randomBytes(18).toString("base64url");

/** ~/paopass-setup-token-<host>.txt */
export const setupTokenPath = (host, home = homedir()) => join(home, `paopass-setup-token-${host}.txt`);

/** The steps on the vault screen, printed by the scripts and written next to the token. */
export const signUpSteps = (host) => [
  `Open https://${host} → "Create account" (a new server opens there by itself).`,
  `Leave "This is the first account on this server" ticked and paste the setup token.`,
  "Choose your master password, then save the Emergency Kit: it has your Secret Key, created at sign-up.",
  "Then delete the token: pnpm --filter @paopass/server run bootstrap --done",
];

/**
 * Writes the token to its file, readable only by you. Any previous file (or a symlink planted in
 * its place) is removed first and the new one is created exclusively.
 */
export function saveSetupToken(host, token, home = homedir()) {
  const path = setupTokenPath(host, home);
  rmSync(path, { force: true });
  const body = [
    `PaoPass setup token for https://${host} (single use, for the owner account):`,
    "",
    token,
    "",
    ...signUpSteps(host).map((s, i) => `${i + 1}. ${s}`),
    "",
  ].join("\n");
  writeFileSync(path, body, { mode: 0o600, flag: "wx" });
  chmodSync(path, 0o600);
  return path;
}

/** Removes the token file; true when there was one. */
export function removeSetupToken(host, home = homedir()) {
  const path = setupTokenPath(host, home);
  try {
    rmSync(path);
    return true;
  } catch {
    return false;
  }
}
