/**
 * A software WebAuthn authenticator for tests: ES256 key, "none" attestation, a real sign
 * counter. It builds the same bytes a security key would (CBOR, authenticator data, DER signature).
 */
import { b64u, concat, fromB64u } from "@paopass/core";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@paopass/core";

type Cbor = number | string | Uint8Array | Cbor[] | Map<number | string, Cbor>;

function head(major: number, n: number): Uint8Array {
  if (n < 24) return new Uint8Array([(major << 5) | n]);
  if (n < 256) return new Uint8Array([(major << 5) | 24, n]);
  return new Uint8Array([(major << 5) | 25, n >> 8, n & 0xff]);
}

export function cbor(v: Cbor): Uint8Array {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = new TextEncoder().encode(v);
    return concat(head(3, b.length), b);
  }
  if (v instanceof Uint8Array) return concat(head(2, v.length), v);
  if (Array.isArray(v)) return concat(head(4, v.length), ...v.map(cbor));
  return concat(head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)]));
}

const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>));
const u32 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);

function derInt(b: Uint8Array): Uint8Array {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  const x = b.subarray(i);
  const v = x[0]! & 0x80 ? concat(new Uint8Array([0]), x) : x;
  return concat(new Uint8Array([0x02, v.length]), v);
}

/** WebCrypto gives r ‖ s; WebAuthn wants an ASN.1 DER ECDSA-Sig-Value. */
function derSignature(raw: Uint8Array): Uint8Array {
  const body = concat(derInt(raw.subarray(0, 32)), derInt(raw.subarray(32)));
  return concat(new Uint8Array([0x30, body.length]), body);
}

const UP = 0x01;
const UV = 0x04;
const AT = 0x40;

export class SoftAuthenticator {
  counter = 0;
  readonly credentialId = crypto.getRandomValues(new Uint8Array(32));
  private keys: CryptoKeyPair | undefined;

  constructor(readonly origin: string) {}

  get id(): string {
    return b64u(this.credentialId);
  }

  async create(o: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON> {
    this.keys ??= (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", this.keys.publicKey)) as JsonWebKey;
    const cose = cbor(
      new Map<number, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, fromB64u(jwk.x!)],
        [-3, fromB64u(jwk.y!)],
      ]),
    );
    const idLen = new Uint8Array([0, this.credentialId.length]);
    const authData = concat(
      await sha256(new TextEncoder().encode(o.rp.id!)),
      new Uint8Array([UP | UV | AT]),
      u32(this.counter),
      new Uint8Array(16),
      idLen,
      this.credentialId,
      cose,
    );
    const clientData = JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: this.origin, crossOrigin: false });
    const attestation = cbor(
      new Map<string, Cbor>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: { clientDataJSON: b64u(new TextEncoder().encode(clientData)), attestationObject: b64u(attestation), transports: ["usb"] },
      clientExtensionResults: {},
    };
  }

  /** `counter`: override the sign counter (to simulate a cloned key); `origin`: the page the browser was on. */
  async get(
    o: PublicKeyCredentialRequestOptionsJSON,
    opts: { counter?: number; origin?: string; rpId?: string } = {},
  ): Promise<AuthenticationResponseJSON> {
    if (opts.counter === undefined) this.counter++;
    const authData = concat(
      await sha256(new TextEncoder().encode(opts.rpId ?? o.rpId!)),
      new Uint8Array([UP | UV]),
      u32(opts.counter ?? this.counter),
    );
    const clientData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: o.challenge, origin: opts.origin ?? this.origin, crossOrigin: false }),
    );
    const raw = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        this.keys!.privateKey,
        concat(authData, await sha256(clientData)) as Uint8Array<ArrayBuffer>,
      ),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: { clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(derSignature(raw)) },
      clientExtensionResults: {},
    };
  }
}
