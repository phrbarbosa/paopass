import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { encryptItem } from "@paopass/core";
import type { AppEnv } from "../src/env.ts";
import { sealTicket } from "../src/lib/tokens.ts";
import { call, jsonOf, register, type TestUser } from "./client.ts";

let userPromise: Promise<TestUser> | undefined;
const user = () => (userPromise ??= register("rt@example.com", "realtime password", { bootstrap: "test-bootstrap-token" }));

const connect = (ticket: string, extra: Record<string, string> = {}) =>
  call("/realtime/connect", {
    headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `paopass.v1, paopass.ticket.${ticket}`, ...extra },
  });
const ticketOf = async (u: TestUser) => (await jsonOf<{ ticket: string }>(await u.api("POST", "/realtime/ticket"))).ticket;

describe("realtime hub", () => {
  it("pushes a change hint to the user's devices after a write", async () => {
    const u = await user();
    const res = await connect(await ticketOf(u));
    expect(res.status).toBe(101);
    expect(res.headers.get("Sec-WebSocket-Protocol")).toBe("paopass.v1");
    const ws = res.webSocket!;
    ws.accept();
    const got = new Promise<any>((resolve) => ws.addEventListener("message", (e) => resolve(JSON.parse(e.data as string))));

    const id = crypto.randomUUID();
    const e = await encryptItem(u.personalVault, id, 1, { title: "x" });
    const r = await u.api("POST", `/vaults/${u.personalVault.vaultId}/items`, {
      items: [{ id, version: 1, keyVersion: 1, wrappedKey: e.wrappedKey, content: e.content }],
    });
    expect(r.status).toBe(201);
    const hint = await got;
    expect(hint).toMatchObject({ t: "changed", vaultId: u.personalVault.vaultId });
    expect(JSON.stringify(hint)).not.toContain(e.content); // no data through the socket
    ws.close();
  });

  it("accepts a ticket once, only from the subprotocol header, only within 30 seconds, only from allowed origins", async () => {
    const u = await user();
    const ticket = await ticketOf(u);
    expect((await call(`/realtime/connect?ticket=${encodeURIComponent(ticket)}`, { headers: { Upgrade: "websocket" } })).status).toBe(401);
    expect((await connect(ticket, { Origin: "https://evil.example" })).status).toBe(403);
    const first = await connect(ticket);
    expect(first.status).toBe(101);
    first.webSocket!.accept();
    first.webSocket!.close();
    const reuse = await connect(ticket);
    expect(reuse.status).toBe(401);

    const expired = await sealTicket(env as unknown as AppEnv, "realtime", { uid: u.userId, did: "d", jti: "j" }, -1);
    expect((await connect(expired)).status).toBe(401);
    expect((await connect("bogus")).status).toBe(401);
    expect((await call(`/realtime/ticket`, { method: "POST" })).status).toBe(401);
  });
});
