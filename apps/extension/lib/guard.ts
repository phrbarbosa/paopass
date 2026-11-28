/**
 * Tiny runtime validators for messages that cross a trust boundary. Every field is checked
 * and unknown keys are rejected, so a message can never smuggle extra data past a handler.
 */
export type Check = (v: unknown) => boolean;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.prototype.toString.call(v) === "[object Object]";

export const str =
  (max = 4096, min = 0): Check =>
  (v) =>
    typeof v === "string" && v.length >= min && v.length <= max;

export const lit =
  (...values: readonly (string | number | boolean)[]): Check =>
  (v) =>
    values.includes(v as string);

export const bool: Check = (v) => typeof v === "boolean";

export const int =
  (min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): Check =>
  (v) =>
    Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;

/** Optional field: absent, `undefined`, or valid. */
export const opt = (c: Check): Check & { optional: true } =>
  Object.assign((v: unknown) => v === undefined || c(v), { optional: true as const });

/** An object with exactly these keys (optional ones may be missing). */
export function shape(spec: Record<string, Check>): Check {
  return (v) => {
    if (!isRecord(v)) return false;
    for (const k of Object.keys(v)) if (!Object.hasOwn(spec, k)) return false;
    for (const [k, c] of Object.entries(spec)) {
      if (!Object.hasOwn(v, k) && !("optional" in c)) return false;
      if (!c(v[k])) return false;
    }
    return true;
  };
}

/** An array of at most `max` valid elements, without duplicates. */
export const arr =
  (item: Check, max: number): Check =>
  (v) =>
    Array.isArray(v) && v.length <= max && new Set(v).size === v.length && v.every((x) => item(x));

/** A record of string values with keys from a fixed set. */
export const dict =
  (keys: readonly string[], value: Check): Check =>
  (v) =>
    isRecord(v) && Object.keys(v).length <= keys.length && Object.entries(v).every(([k, x]) => keys.includes(k) && value(x));

/** Build a discriminated-union guard over `t` from one validator per message type. */
export function union<T extends { t: string }>(checks: { [K in T["t"]]: Check }): (v: unknown) => v is T {
  return (v): v is T => isRecord(v) && typeof v.t === "string" && Object.hasOwn(checks, v.t) && checks[v.t as T["t"]](v);
}
