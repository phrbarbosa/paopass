import * as opaque from "../vendor/opaque/index.js";
import type { AppEnv } from "../env.ts";

export async function opaqueServer(env: AppEnv) {
  if (!env.OPAQUE_SERVER_SETUP) throw new Error("OPAQUE_SERVER_SETUP secret is not configured");
  await opaque.ready;
  return { o: opaque.server, setup: env.OPAQUE_SERVER_SETUP };
}

export function identifiers(env: AppEnv, userId: string) {
  return { client: userId, server: env.INSTANCE_ORIGIN };
}
