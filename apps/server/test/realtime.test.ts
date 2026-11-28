import { describe, expect, it } from "vitest";
import { encryptItem } from "@paopass/core";
import { call, jsonOf, register } from "./client.ts";

describe("realtime hub", () => {
  it("pushes a change hint to the user's devices after a write, and rejects bad tickets", async () => {
    const u = await register("rt@example.com", "realtime password", { bootstrap: "test-bootstrap-token" });
    const { ticket } = await jsonOf<{ ticket: string }>(await u.api("POST", "/realtime/ticket"));

    const res = await call(`/realtime/connect?ticket=${encodeURIComponent(ticket)}`, { headers: { Upgrade: "websocket" } });
    expect(res.status).toBe(101);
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

    expect((await call(`/realtime/connect?ticket=bogus`, { headers: { Upgrade: "websocket" } })).status).toBe(401);
    expect((await call(`/realtime/ticket`, { method: "POST" })).status).toBe(401);
  });
});
