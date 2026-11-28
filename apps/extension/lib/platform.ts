import * as opaque from "@serenity-kit/opaque";
import { type Platform } from "@paopass/core";
import { IdbKV } from "@paopass/core/client/idb";

export const kv = new IdbKV("paopass-ext");

export function makePlatform(baseUrl: string, onSessionLost: () => void): Platform {
  return { baseUrl: `${baseUrl.replace(/\/$/, "")}/api/v1`, opaque: opaque as unknown as Platform["opaque"], kv, onSessionLost };
}

export function normalizeServer(input: string): string {
  const u = new URL(input.includes("://") ? input : `https://${input}`);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"))) {
    throw new Error("The server must use https://");
  }
  return u.origin;
}
