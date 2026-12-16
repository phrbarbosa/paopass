/**
 * Two tabs of the web vault are two clients sharing one device (one storage, one session).
 * The refresh token rotates on every use and a stale one ends the session as stolen, so the
 * tabs must take turns and pick up each other's newest token instead of logging the user out.
 */
import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { LockedDevice, MemoryKV, hkdf, register, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
const worker = () => (exports as unknown as { default: Fetcher }).default;

/** One lock per name shared by every "tab", like the Web Locks API within a browser profile. */
function locks() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const prev = tails.get(name) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    tails.set(
      name,
      run.catch(() => {}),
    );
    return run;
  };
}
function platform(kv: MemoryKV, lock?: Platform["lock"]): Platform {
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv,
    fetch: (i: RequestInfo | URL, init?: RequestInit) => worker().fetch(i, init),
    localKdf: fastKdf,
    ...(lock ? { lock } : {}),
  };
}

/** Deep copy; CryptoKeys are kept as they are (IndexedDB clones them, workerd cannot). */
function copy<T>(v: T): T {
  if (v instanceof CryptoKey || v === null || typeof v !== "object") return v;
  if (v instanceof Uint8Array) return v.slice() as T;
  if (Array.isArray(v)) return v.map(copy) as T;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) as T;
}
/** Like IndexedDB: every read and write is a copy, so tabs never share objects. */
class CloningKV extends MemoryKV {
  override async get<T>(k: string) {
    const v = await super.get<T>(k);
    return copy(v);
  }
  override async set(k: string, v: unknown) {
    await super.set(k, copy(v));
  }
}

const PW = "multi tab test password";

describe("several tabs on one device", () => {
  it("keep the session when each renews its token in turn, and concurrently", async () => {
    const kv = new CloningKV();
    const lock = locks();
    const { session: first } = await register(platform(kv, lock), {
      email: "tabs@example.com",
      password: PW,
      bootstrap: "test-bootstrap-token",
      deviceName: "laptop",
    });
    first.lock();
    const tab = async () => (await LockedDevice.restore(platform(kv, lock)))!.unlock(PW);
    const a = await tab();
    const b = await tab();

    await a.api.refresh();
    await b.api.refresh(); // b's in-memory token is stale: must adopt a's newer one
    await a.api.refresh();
    await Promise.all([a.api.refresh(), b.api.refresh(), a.sync(), b.sync()]);
    await a.sync();
    await b.sync();

    // Writing other device state (pins, vault list) must not bring a retired token back.
    await b.disablePin();
    await a.api.refresh();
    await b.disablePin();
    await b.api.refresh();

    const c = await tab(); // a later tab (or a reload) still gets in
    await c.sync();
    expect(c.items()).toEqual([]);
  });
});
