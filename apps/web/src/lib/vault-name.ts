/**
 * The personal vault is created as "Personal" (its name is stored encrypted, so it can't follow
 * the UI language). While it keeps that default name it is shown translated (`vaultName`).
 */
export function isDefaultPersonal(v: { kind: string; name: string }): boolean {
  return v.kind === "personal" && v.name === "Personal";
}
