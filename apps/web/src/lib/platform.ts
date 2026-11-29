import * as opaque from "@serenity-kit/opaque";
import type { DecryptPgp, Platform } from "@paopass/core";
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

/** openpgp is large; load it only when someone imports an encrypted Proton export. */
export const decryptPgp: DecryptPgp = async (data, passphrase) => {
  const pgp = await import("openpgp");
  const text = new TextDecoder().decode(data);
  const message = text.trimStart().startsWith("-----BEGIN PGP")
    ? await pgp.readMessage({ armoredMessage: text })
    : await pgp.readMessage({ binaryMessage: data });
  const { data: out } = await pgp.decrypt({ message, passwords: [passphrase], format: "utf8" });
  return out as string;
};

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
