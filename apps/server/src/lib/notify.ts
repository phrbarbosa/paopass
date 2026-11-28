import type { Context } from "hono";
import type { SocketFilter } from "../do/sync-hub.ts";
import type { AppEnv, HonoEnv } from "../env.ts";

export function hub(env: AppEnv, userId: string) {
  const ns = env.SYNC_HUB;
  return ns.get(ns.idFromName(userId));
}

/** Tell every member of a vault (or explicit users) that something changed. Fire-and-forget. */
export function notifyVault(c: Context<HonoEnv>, vaultId: string, rev?: number) {
  const fromDevice = c.get("auth")?.deviceId;
  c.executionCtx.waitUntil(
    (async () => {
      const { results } = await c.env.DB.prepare("SELECT user_id FROM vault_members WHERE vault_id = ?")
        .bind(vaultId)
        .all<{ user_id: string }>();
      await Promise.allSettled(results.map((r) => hub(c.env, r.user_id).notify({ vaultId, rev, fromDevice })));
    })().catch(() => {}),
  );
}

export function notifyUsers(c: Context<HonoEnv>, userIds: string[], reason: string) {
  const fromDevice = c.get("auth")?.deviceId;
  c.executionCtx.waitUntil(Promise.allSettled(userIds.map((u) => hub(c.env, u).notify({ reason, fromDevice }))).then(() => {}));
}

/** Closes a user's realtime sockets whose session just ended. Fire-and-forget (one DO request). */
export function disconnectSockets(c: Context<HonoEnv>, userId: string, filter: SocketFilter, reason?: string) {
  c.executionCtx.waitUntil(
    hub(c.env, userId)
      .disconnect(filter, reason)
      .then(
        () => {},
        () => {},
      ),
  );
}
