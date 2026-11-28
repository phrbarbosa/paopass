import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import worker from "../src/index.ts";
import { jsonOf, register } from "./client.ts";

function mail(to: string) {
  const calls = { forwarded: [] as string[], rejected: [] as string[], headers: [] as Headers[] };
  const msg = {
    from: "sender@outside.example",
    to,
    headers: new Headers(),
    raw: new ReadableStream(),
    rawSize: 10,
    setReject: (r: string) => calls.rejected.push(r),
    forward: async (dest: string, h?: Headers) => {
      calls.forwarded.push(dest);
      if (h) calls.headers.push(h);
    },
    reply: async () => {},
  } as unknown as ForwardableEmailMessage;
  return { msg, calls };
}

const deliver = (m: ForwardableEmailMessage) =>
  worker.email!(m, env as never, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);

let ownerSk: Uint8Array | undefined;

describe("e-mail aliases", () => {
  it("creates aliases, forwards mail to the owner, and rejects disabled/unknown ones", async () => {
    const u = await register("alias-owner@example.com", "alias owner password", { bootstrap: "test-bootstrap-token" });
    ownerSk = u.secretKey;

    const r1 = await u.api("POST", "/aliases", { mode: "random" });
    expect(r1.status).toBe(201);
    const a1 = await jsonOf<{ address: string; destination: string }>(r1);
    expect(a1.address).toMatch(/^[a-z-]+\.[a-z-]+\d{1,2}@alias\.localhost$/);
    expect(a1.destination).toBe("alias-owner@example.com");

    const r2 = await u.api("POST", "/aliases", { mode: "custom", prefix: "Netflix" });
    const a2 = await jsonOf<{ address: string }>(r2);
    expect(a2.address).toMatch(/^netflix\.[a-z2-9]{5}@alias\.localhost$/);
    expect((await u.api("POST", "/aliases", { mode: "custom", prefix: "bad prefix!" })).status).toBe(400);

    // forwarded (case-insensitive recipient)
    const m1 = mail(a1.address.toUpperCase());
    await deliver(m1.msg);
    expect(m1.calls.forwarded).toEqual(["alias-owner@example.com"]);
    expect(m1.calls.headers[0]!.get("X-PaoPass-Alias")).toBe(a1.address);

    // disabled -> rejected and counted
    expect((await u.api("PUT", `/aliases/${encodeURIComponent(a1.address)}`, { enabled: false })).status).toBe(204);
    const m2 = mail(a1.address);
    await deliver(m2.msg);
    expect(m2.calls.forwarded).toEqual([]);
    expect(m2.calls.rejected).toHaveLength(1);

    // unknown and foreign domains -> rejected
    for (const to of ["nobody@alias.localhost", `x@evil.example`]) {
      const m = mail(to);
      await deliver(m.msg);
      expect(m.calls.rejected).toHaveLength(1);
      expect(m.calls.forwarded).toHaveLength(0);
    }

    const list = await jsonOf<any>(await u.api("GET", "/aliases"));
    expect(list.domain).toBe("alias.localhost");
    const s1 = list.aliases.find((a: any) => a.address === a1.address);
    expect(s1).toMatchObject({ enabled: false, forwarded: 1, blocked: 1 });

    // delete -> mail bounces
    expect((await u.api("DELETE", `/aliases/${encodeURIComponent(a2.address)}`)).status).toBe(204);
    const m3 = mail(a2.address);
    await deliver(m3.msg);
    expect(m3.calls.rejected).toHaveLength(1);
  });

  it("does not let one user see or manage another user's alias", async () => {
    const { login, Device } = await import("./client.ts");
    const owner = (await login("alias-owner@example.com", "alias owner password", ownerSk!, await Device.create())).user!;
    const inv = await jsonOf<{ code: string }>(await owner.api("POST", "/admin/invites", { email: "eve@example.com", role: "member" }));
    const eve = await register("eve@example.com", "eve password 123", { invite: inv.code });
    const a = await jsonOf<{ address: string }>(await owner.api("POST", "/aliases", { mode: "random" }));
    expect((await eve.api("PUT", `/aliases/${encodeURIComponent(a.address)}`, { enabled: false })).status).toBe(404);
    expect((await eve.api("DELETE", `/aliases/${encodeURIComponent(a.address)}`)).status).toBe(404);
    const eveList = await jsonOf<any>(await eve.api("GET", "/aliases"));
    expect(eveList.aliases).toEqual([]);
    // and a disabled account's aliases stop forwarding
    const eveAlias = await jsonOf<{ address: string }>(await eve.api("POST", "/aliases", { mode: "random" }));
    const users = await jsonOf<any>(await owner.api("GET", "/admin/users"));
    const eveId = users.users.find((x: any) => x.email === "eve@example.com").id;
    expect((await owner.api("PUT", `/admin/users/${eveId}`, { disabled: true })).status).toBe(204);
    const m = mail(eveAlias.address);
    await deliver(m.msg);
    expect(m.calls.forwarded).toHaveLength(0);
    expect(m.calls.rejected).toHaveLength(1);
  });
});
