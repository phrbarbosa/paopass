import * as v from "valibot";

export const b64u = (max: number) => v.pipe(v.string(), v.maxLength(max), v.regex(/^[A-Za-z0-9_-]+$/, "must be base64url"));
export const uuid = v.pipe(v.string(), v.uuid());
export const email = v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(254), v.email());
export const posInt = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(Number.MAX_SAFE_INTEGER));
export const nonNegInt = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(Number.MAX_SAFE_INTEGER));
export const sendId = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{22}$/, "must be a send id"));
export const sha256Id = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/, "must be an id"));
export const aliasAddress = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.maxLength(254),
  v.regex(/^[a-z0-9][a-z0-9._-]{0,63}@[a-z0-9][a-z0-9.-]{0,189}$/, "must be an alias address"),
);
export const deviceName = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80));

/** Public EC P-256 JWK; any extra members (incl. private "d") are rejected. */
export const p256Jwk = v.strictObject({
  kty: v.literal("EC"),
  crv: v.literal("P-256"),
  x: b64u(43),
  y: b64u(43),
});

export const publicKeys = v.strictObject({
  encPk: b64u(1700),
  signPk: b64u(43),
  selfSig: b64u(86),
});

/** Item ciphertext limit: attachments go to R2, so 128 KiB of b64u is plenty. */
export const MAX_ITEM_CONTENT = 175_000;

export async function json<T extends v.GenericSchema>(req: Request, schema: T): Promise<v.InferOutput<T>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = undefined;
  }
  return v.parse(schema, body);
}

/** X-Wing ct (1120) + enc box (1 + 12 + 32 + 16) = 1181 bytes → 1575 b64u chars. */
export const SEALED_KEY_MAX = 1600;
