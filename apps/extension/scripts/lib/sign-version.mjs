// Version of a signed Firefox build. addons.mozilla.org needs a new version for every upload, but
// bumping the tracked package.json for each private build makes the next `git pull` conflict.
// So the build is signed as `${package version}.${n}` (Firefox accepts a fourth numeric part),
// with n from apps/extension/.sign-counter (gitignored, next to .gecko-id), counted up after each
// successful sign. The count never restarts, so a later package version still sorts higher.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** One part of a Firefox version: a number of up to nine digits, without leading zeros. */
const isPart = (s) => /^(0|[1-9][0-9]{0,8})$/.test(s);

/** @param {string} pkgVersion X.Y.Z  @param {number} n the counter (1, 2, …) */
export function signedVersion(pkgVersion, n) {
  const parts = pkgVersion.split(".");
  if (parts.length !== 3 || !parts.every(isPart))
    throw new Error(`package version "${pkgVersion}" must be X.Y.Z (numbers only) to add the build number`);
  if (!Number.isSafeInteger(n) || n < 1 || n > 999_999_999) throw new Error(`sign counter ${n} must be a whole number from 1`);
  return `${pkgVersion}.${n}`;
}

function readCounter(file) {
  if (!existsSync(file)) return 0;
  const raw = readFileSync(file, "utf8").trim();
  if (!isPart(raw)) throw new Error(`${file}: the sign counter must be a number (it holds "${raw}")`);
  return Number(raw);
}

/**
 * The version to sign next. Nothing is written: call `recordSigned` once Mozilla accepted it.
 * @param {{ file: string, pkgVersion: string }} o
 * @returns {{ version: string, n: number }}
 */
export function nextSignVersion({ file, pkgVersion }) {
  const n = readCounter(file) + 1;
  return { version: signedVersion(pkgVersion, n), n };
}

/** Remember that build number `n` was signed (Mozilla never accepts the same version twice). */
export function recordSigned(file, n) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${n}\n`, { mode: 0o644 });
}
