import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { isLocalOrigin } from "./config.ts";

export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "forbidden_origin"
  | "misdirected"
  | "twofa_required"
  | "challenge_required"
  | "challenge_failed"
  | "not_found"
  | "conflict"
  | "owns_shared_vault"
  | "twofa_reseal_needed"
  | "payload_too_large"
  | "unsupported_media_type"
  | "rate_limited"
  | "internal"
  | "misconfigured"
  | "challenge_unavailable"
  | "pin_wrong"
  | "pin_unavailable";

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  forbidden_origin: 403,
  misdirected: 421,
  twofa_required: 403,
  challenge_required: 403,
  challenge_failed: 403,
  not_found: 404,
  conflict: 409,
  owns_shared_vault: 409,
  twofa_reseal_needed: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  internal: 500,
  misconfigured: 503,
  challenge_unavailable: 503,
  pin_wrong: 401,
  pin_unavailable: 410,
};

export class ApiError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string = code,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
  get status() {
    return STATUS[this.code];
  }
}

function validationMessage(err: v.ValiError<v.GenericSchema>, detailed: boolean): string {
  if (!detailed) return "invalid request";
  const issue = err.issues[0];
  const path = issue?.path?.map((p: { key: unknown }) => String(p.key)).join(".") ?? "";
  return `invalid ${path || "body"}: ${issue?.message ?? ""}`;
}

export function onError(err: Error, c: Context<HonoEnv>): Response {
  if (err instanceof ApiError) {
    const headers: Record<string, string> = {};
    if (err.code === "rate_limited" && typeof err.extra?.retryAfter === "number") {
      headers["Retry-After"] = String(err.extra.retryAfter);
    }
    return c.json({ error: err.code, message: err.message, ...err.extra }, err.status as 400, headers);
  }
  if (err instanceof v.ValiError) {
    return c.json({ error: "bad_request", message: validationMessage(err, isLocalOrigin(c.env.INSTANCE_ORIGIN)) }, 400);
  }
  if (err instanceof HTTPException) {
    return c.json({ error: err.status === 413 ? "payload_too_large" : "bad_request", message: err.message }, err.status);
  }
  console.error("unhandled", err);
  return c.json({ error: "internal", message: "internal error" }, 500);
}
