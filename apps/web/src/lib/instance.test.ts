import { describe, expect, it } from "vitest";
import { awaitingOwner } from "./instance.ts";

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("awaitingOwner", () => {
  it("asks GET /instance without credentials or cache", async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const f = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ setup: true }));
    }) as unknown as typeof fetch;
    expect(await awaitingOwner("https://pass.example/api/v1", f)).toBe(true);
    expect(seen).toEqual({ url: "https://pass.example/api/v1/instance", init: { credentials: "omit", cache: "no-store" } });
  });

  it("is true only for setup === true", async () => {
    expect(await awaitingOwner("", answer({ name: "PaoPass", setup: false }))).toBe(false);
    expect(await awaitingOwner("", answer({ name: "PaoPass" }))).toBe(false); // older servers
    expect(await awaitingOwner("", answer({ setup: "true" }))).toBe(false);
    expect(await awaitingOwner("", answer(null))).toBe(false);
  });

  it("reads errors and offline as false", async () => {
    expect(await awaitingOwner("", answer({ setup: true }, 503))).toBe(false);
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await awaitingOwner("", offline)).toBe(false);
    const notJson = (async () => new Response("<html>")) as unknown as typeof fetch;
    expect(await awaitingOwner("", notJson)).toBe(false);
  });
});
