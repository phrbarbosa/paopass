import * as opaque from "@serenity-kit/opaque";
import { describe, expect, it } from "vitest";
import { Api, ApiError, challengeOf, type ChallengeRequest } from "../src/client/api.ts";
import { formatSecretKey, generateSecretKey } from "../src/crypto/secret-key.ts";
import { MemoryKV, login, type Platform } from "../src/client/session.ts";

const ORIGIN = "https://verify.example";
const required = (action = "login", origin = ORIGIN) =>
  Response.json({ error: "challenge_required", message: "complete the bot check", challenge: { origin, action } }, { status: 403 });

/** A fake server: answers each request with the next response and records what it received. */
function fakeFetch(...responses: Response[]) {
  const seen: { url: string; method: string; headers: Record<string, string>; body: string | undefined }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    seen.push({
      url,
      method: init.method ?? "GET",
      headers: { ...(init.headers as Record<string, string>) },
      body: init.body as string | undefined,
    });
    const r = responses.shift();
    if (!r) throw new Error("no more responses");
    return r;
  }) as typeof fetch;
  return { f, seen };
}

describe("challengeOf", () => {
  it("reads a well-formed challenge_required body", () => {
    expect(challengeOf({ error: "challenge_required", challenge: { origin: ORIGIN, action: "send" } })).toEqual({
      origin: ORIGIN,
      action: "send",
    });
    expect(challengeOf({ error: "challenge_required", challenge: { origin: "http://localhost:8792", action: "login" } })).toEqual({
      origin: "http://localhost:8792",
      action: "login",
    });
  });

  it("ignores anything else", () => {
    for (const body of [
      null,
      "challenge_required",
      { error: "forbidden", challenge: { origin: ORIGIN, action: "login" } },
      { error: "challenge_required" },
      { error: "challenge_required", challenge: { origin: ORIGIN, action: "delete-everything" } },
      { error: "challenge_required", challenge: { origin: "http://verify.example", action: "login" } },
      { error: "challenge_required", challenge: { origin: `${ORIGIN}/path`, action: "login" } },
      { error: "challenge_required", challenge: { origin: "javascript:alert(1)", action: "login" } },
      { error: "challenge_required", challenge: { origin: "data:text/html,hi", action: "login" } },
      { error: "challenge_required", challenge: { origin: 42, action: "login" } },
      { error: "challenge_required", challenge: { origin: "https://*.example", action: "login" } },
    ])
      expect(challengeOf(body), JSON.stringify(body)).toBeNull();
  });
});

describe("Api.public with a challenge handler", () => {
  it("solves the challenge once and repeats the same request with the token", async () => {
    const { f, seen } = fakeFetch(required("send"), Response.json({ ok: 1 }));
    const asked: ChallengeRequest[] = [];
    const api = new Api({ baseUrl: "https://pass.example/api/v1", fetch: f, challenge: async (r) => (asked.push(r), "tok-1") });
    await expect(api.public("POST", "/public/sends/x/open", { auth: "a" })).resolves.toEqual({ ok: 1 });
    expect(asked).toEqual([{ origin: ORIGIN, action: "send" }]);
    expect(seen).toHaveLength(2);
    expect(seen[0]!.headers["PP-Challenge"]).toBeUndefined();
    expect(seen[1]).toEqual({ ...seen[0], headers: { ...seen[0]!.headers, "PP-Challenge": "tok-1" } });
  });

  it("asks only once: a second challenge_required is thrown", async () => {
    const { f, seen } = fakeFetch(required(), required());
    let calls = 0;
    const api = new Api({ baseUrl: "https://pass.example/api/v1", fetch: f, challenge: async () => (calls++, "tok") });
    const err = await api.public("POST", "/auth/login/start", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe("challenge_required");
    expect(calls).toBe(1);
    expect(seen).toHaveLength(2);
  });

  it("passes on the handler's rejection (e.g. the person cancelled) without retrying", async () => {
    const { f, seen } = fakeFetch(required());
    const cancelled = new Error("cancelled");
    const api = new Api({ baseUrl: "https://pass.example/api/v1", fetch: f, challenge: () => Promise.reject(cancelled) });
    await expect(api.public("POST", "/auth/login/start", {})).rejects.toBe(cancelled);
    expect(seen).toHaveLength(1);
  });

  it("throws the ApiError as is without a handler", async () => {
    const { f } = fakeFetch(required());
    const api = new Api({ baseUrl: "https://pass.example/api/v1", fetch: f });
    const err = (await api.public("POST", "/auth/login/start", {}).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code]).toEqual([403, "challenge_required"]);
    expect(err.body.challenge).toEqual({ origin: ORIGIN, action: "login" });
  });

  it("does not call the handler for other 403s or malformed challenges", async () => {
    const { f, seen } = fakeFetch(
      Response.json({ error: "forbidden", message: "no" }, { status: 403 }),
      required("login", "http://evil.example"),
      Response.json({ error: "challenge_failed", message: "the bot check failed" }, { status: 403 }),
    );
    let calls = 0;
    const api = new Api({ baseUrl: "https://pass.example/api/v1", fetch: f, challenge: async () => (calls++, "tok") });
    for (const code of ["forbidden", "challenge_required", "challenge_failed"])
      await expect(api.public("POST", "/auth/login/start", {})).rejects.toMatchObject({ code });
    expect(calls).toBe(0);
    expect(seen).toHaveLength(3);
  });
});

describe("Platform.challenge", () => {
  it("login() uses it for login/start", async () => {
    const { f, seen } = fakeFetch(required("login"), Response.json({ error: "rate_limited", message: "slow down" }, { status: 429 }));
    const p: Platform = {
      baseUrl: "https://pass.example/api/v1",
      opaque,
      kv: new MemoryKV(),
      fetch: f,
      challenge: async () => "tok-login",
    };
    const secretKey = formatSecretKey(generateSecretKey());
    await expect(login(p, { email: "a@example.com", password: "pw", secretKey, deviceName: "t" })).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(seen.map((s) => s.url)).toEqual([
      "https://pass.example/api/v1/auth/login/start",
      "https://pass.example/api/v1/auth/login/start",
    ]);
    expect(seen[0]!.headers["PP-Challenge"]).toBeUndefined();
    expect(seen[1]!.headers["PP-Challenge"]).toBe("tok-login");
    expect(seen[1]!.body).toBe(seen[0]!.body);
  });
});
