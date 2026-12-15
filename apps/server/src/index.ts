import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv, HonoEnv } from "./env.ts";
import { requireAuth } from "./lib/auth.ts";
import { ApiError, onError } from "./lib/errors.ts";
import { configGuard, contentTypeGuard, hostGuard, isAttachmentUpload, originGuard, securityHeaders } from "./lib/guards.ts";
import { account } from "./routes/account.ts";
import { accountLifecycle } from "./routes/account-lifecycle.ts";
import { aliases, handleEmail } from "./routes/aliases.ts";
import { admin } from "./routes/admin.ts";
import { auth } from "./routes/auth.ts";
import { pinAuth, pinSettings } from "./routes/pin.ts";
import { sync } from "./routes/sync.ts";
import { realtime } from "./routes/realtime.ts";
import { twofa } from "./routes/twofa.ts";
import { webauthn } from "./routes/webauthn.ts";
import { members } from "./routes/members.ts";
import { recovery, recoverySettings } from "./routes/recovery.ts";
import { publicSends, sends } from "./routes/sends.ts";
import { attachments } from "./routes/attachments.ts";
import { reauth } from "./routes/reauth.ts";
import { vaults } from "./routes/vaults.ts";
import { meta, wellKnown } from "./routes/meta.ts";
import { runMaintenance } from "./maintenance.ts";

export { RateLimiter } from "./do/rate-limiter.ts";
export { SyncHub } from "./do/sync-hub.ts";

export const app = new Hono<HonoEnv>();

app.onError(onError);
app.notFound((c) => c.json({ error: "not_found", message: "no such route" }, 404));

app.use("*", securityHeaders);
app.use("/api/*", configGuard);
app.use("*", hostGuard);
app.use("/api/*", originGuard);
app.use("/api/*", contentTypeGuard);
const jsonLimit = bodyLimit({
  maxSize: 4 * 1024 * 1024,
  onError: () => {
    throw new ApiError("payload_too_large", "request body too large");
  },
});
// Only the attachment upload itself (PUT on the exact path) streams to R2 with its own size limit;
// every other request, including other methods on attachment paths, gets the JSON limit.
app.use("/api/*", (c, next) => (isAttachmentUpload(c.req.method, c.req.path) ? next() : jsonLimit(c, next)));

const api = new Hono<HonoEnv>();
api.route("/", meta);
api.route("/auth", auth);
api.route("/auth/recover", recovery);
api.route("/auth/pin", pinAuth);
api.use("/sync/*", requireAuth);
api.use("/vaults/*", requireAuth);
api.use("/account/*", requireAuth);
api.use("/account", requireAuth);
api.use("/admin/*", requireAuth);
api.use("/aliases/*", requireAuth);
api.use("/aliases", requireAuth);
api.use("/sends/*", requireAuth);
api.use("/sends", requireAuth);
api.route("/sync", sync);
api.route("/vaults", attachments);
api.route("/vaults", members);
api.route("/vaults", vaults);
api.route("/account/2fa", twofa);
api.route("/account/webauthn", webauthn);
api.route("/account/recovery", recoverySettings);
api.route("/account/reauth", reauth);
api.route("/account/pin", pinSettings);
api.route("/account", accountLifecycle);
api.route("/account", account);
api.route("/admin", admin);
api.route("/aliases", aliases);
api.route("/realtime", realtime);
api.route("/sends", sends);
api.route("/public/sends", publicSends);
app.route("/api/v1", api);
app.route("/.well-known", wellKnown);

export default {
  fetch: app.fetch,
  async email(message, env) {
    await handleEmail(message, env);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runMaintenance(env));
  },
} satisfies ExportedHandler<AppEnv>;
