import * as opaque from "@serenity-kit/opaque";
import type { Platform } from "@paopass/core";
import { solveChallenge } from "./challenge.svelte.ts";
import { IdbKV } from "./kv.ts";

export const kv = new IdbKV();

export function platform(onSessionLost?: () => void): Platform {
  return {
    baseUrl: `${location.origin}/api/v1`,
    opaque: opaque,
    kv,
    onSessionLost,
    challenge: solveChallenge,
  };
}

export { decryptPgp } from "./pgp.ts";

export function deviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Firefox\//.test(ua)
    ? "Firefox"
    : /Edg\//.test(ua)
      ? "Edge"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return `${browser}${os ? " on " + os : ""} (web)`;
}

/** QR scanning needs the BarcodeDetector API and a camera (Chrome/Edge on Android, ChromeOS, macOS). */
export const canScanQr = () => "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia;
