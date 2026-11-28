/**
 * Send links (crypto-spec §7): https://host/send#<id>.<key>
 *   K      = key (32 random bytes), or HKDF(key ‖ Argon2id(password, salt)) with a password
 *   body   = enc(HKDF(K, "paopass/v1/send-enc"), json, aad("send", id))
 *   auth   = HKDF(K, "paopass/v1/send-auth")   — proves knowledge before a view is counted
 * The fragment never reaches the server.
 */
import { argon2id } from "hash-wasm";
import { aad, decrypt, encrypt, importKey } from "./aead.ts";
import { b64u, concat, fromB64u, fromUtf8, randomBytes, utf8 } from "./bytes.ts";
import { hkdf } from "./kdf.ts";
import { sha256 } from "@noble/hashes/sha2.js";

export interface SendPayload {
  text: string;
  title?: string;
}

export type SendKdf = (password: string, salt: Uint8Array) => Promise<Uint8Array>;
const argon: SendKdf = (password, salt) =>
  argon2id({
    password: password.normalize("NFKC"),
    salt,
    iterations: 3,
    memorySize: 65536,
    parallelism: 4,
    hashLength: 32,
    outputType: "binary",
  });

async function material(key: Uint8Array, password: string | undefined, salt: Uint8Array | undefined, kdf: SendKdf) {
  if (!password) return key;
  return hkdf(concat(key, await kdf(password, salt!)), "", "paopass/v1/send-password");
}

export async function sendAuth(key: Uint8Array, password?: string, salt?: Uint8Array, kdf: SendKdf = argon): Promise<string> {
  return b64u(await hkdf(await material(key, password, salt, kdf), "", "paopass/v1/send-auth"));
}

/** Prepare a Send. The caller POSTs everything but `key`, and builds the link `#id.key`. */
export async function sealSend(payload: SendPayload, password?: string, kdf: SendKdf = argon) {
  const id = b64u(randomBytes(16));
  const key = randomBytes(32);
  const salt = password ? randomBytes(16) : undefined;
  const m = await material(key, password, salt, kdf);
  const auth = await hkdf(m, "", "paopass/v1/send-auth");
  const ciphertext = b64u(
    await encrypt(await importKey(await hkdf(m, "", "paopass/v1/send-enc")), utf8(JSON.stringify(payload)), aad("send", id)),
  );
  return { id, key: b64u(key), passwordSalt: salt ? b64u(salt) : undefined, authHash: b64u(sha256(auth)), ciphertext };
}

export async function openSend(
  id: string,
  keyB64u: string,
  ciphertext: string,
  password?: string,
  salt?: string,
  kdf: SendKdf = argon,
): Promise<SendPayload> {
  const m = await material(fromB64u(keyB64u), password, salt ? fromB64u(salt) : undefined, kdf);
  return JSON.parse(
    fromUtf8(await decrypt(await importKey(await hkdf(m, "", "paopass/v1/send-enc")), fromB64u(ciphertext), aad("send", id))),
  );
}
