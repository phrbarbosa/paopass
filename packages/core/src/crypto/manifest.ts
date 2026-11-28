/** Owner-signed, hash-chained vault membership manifests (crypto-spec §4.4). */
import { sha256 } from "@noble/hashes/sha2.js";
import { b64u, fromB64u, utf8 } from "./bytes.ts";
import { sign, verify } from "./sign.ts";

export type ManifestRole = "owner" | "write" | "read";

export interface ManifestMember {
  userId: string;
  role: ManifestRole;
  /** Safety number of the member's public keys when they were added. */
  fingerprint: string;
}

export interface Manifest {
  vaultId: string;
  version: number;
  ownerId: string;
  /** b64u(SHA-256(canonical(previous manifest))), "" for version 1. */
  prevHash: string;
  members: ManifestMember[];
}

export interface SignedManifest {
  m: Manifest;
  sig: string;
}

const DOMAIN = "paopass/v1/manifest";

/** Deterministic encoding: fixed key order, members sorted by user id. */
export function canonicalManifest(m: Manifest): string {
  const members = [...m.members]
    .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))
    .map((x) => ({ userId: x.userId, role: x.role, fingerprint: x.fingerprint }));
  return JSON.stringify({ vaultId: m.vaultId, version: m.version, ownerId: m.ownerId, prevHash: m.prevHash, members });
}

export function manifestHash(m: Manifest): string {
  return b64u(sha256(utf8(canonicalManifest(m))));
}

export function signManifest(m: Manifest, ownerSignSk: Uint8Array): SignedManifest {
  return { m, sig: b64u(sign(ownerSignSk, DOMAIN, utf8(canonicalManifest(m)))) };
}

export function verifyManifest(s: SignedManifest, ownerSignPk: Uint8Array): boolean {
  try {
    return verify(ownerSignPk, DOMAIN, utf8(canonicalManifest(s.m)), fromB64u(s.sig));
  } catch {
    return false;
  }
}

/** Next manifest in the chain (version + 1, prevHash of the current one). */
export function nextManifest(cur: Manifest, members: ManifestMember[]): Manifest {
  return { vaultId: cur.vaultId, ownerId: cur.ownerId, version: cur.version + 1, prevHash: manifestHash(cur), members };
}
