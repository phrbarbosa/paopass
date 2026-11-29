import * as opaque from "../vendor/opaque/index.js";
import type { AppEnv } from "../env.ts";
import { ApiError } from "./errors.ts";

export async function opaqueServer(env: AppEnv) {
  if (!env.OPAQUE_SERVER_SETUP) throw new Error("OPAQUE_SERVER_SETUP secret is not configured");
  await opaque.ready;
  return { o: opaque.server, setup: env.OPAQUE_SERVER_SETUP };
}

export function identifiers(env: AppEnv, userId: string) {
  return { client: userId, server: env.INSTANCE_ORIGIN };
}

/** Runs an OPAQUE server step on client-supplied bytes: bytes that don't decode are the client's error (400), not ours. */
export function opaqueInput<T>(step: () => T): T {
  try {
    return step();
  } catch {
    throw new ApiError("bad_request", "invalid OPAQUE message");
  }
}
