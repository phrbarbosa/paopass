import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import * as v from "valibot";

export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "payload_too_large"
  | "internal";

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  internal: 500,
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

export function onError(err: Error, c: Context): Response {
  if (err instanceof ApiError) {
    const headers: Record<string, string> = {};
    if (err.code === "rate_limited" && typeof err.extra?.retryAfter === "number") {
      headers["Retry-After"] = String(err.extra.retryAfter);
    }
    return c.json({ error: err.code, message: err.message, ...err.extra }, err.status as 400, headers);
  }
  if (err instanceof v.ValiError) {
    const issue = err.issues[0];
    const path = issue?.path?.map((p: { key: unknown }) => String(p.key)).join(".") ?? "";
    return c.json({ error: "bad_request", message: `invalid ${path || "body"}: ${issue?.message ?? ""}` }, 400);
  }
  if (err instanceof HTTPException) {
    return c.json({ error: err.status === 413 ? "payload_too_large" : "bad_request", message: err.message }, err.status);
  }
  console.error("unhandled", err);
  return c.json({ error: "internal", message: "internal error" }, 500);
}
