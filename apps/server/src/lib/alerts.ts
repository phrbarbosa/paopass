import type { Context } from "hono";
import type { HonoEnv } from "../env.ts";
import { instanceName } from "./config.ts";
import { sendAlert } from "./mail.ts";

export type AlertKind =
  | "new_device"
  | "recovered"
  | "refresh_reuse"
  | "twofa_disabled"
  | "recovery_changed"
  | "password_changed"
  | "device_revoked"
  | "account_disabled"
  | "made_admin"
  | "pin_erased";

interface Template {
  subject: string;
  body: string;
  /** Advice for the case "this wasn't me". */
  ifNotYou: string;
}

const TEMPLATES: Record<AlertKind, Template> = {
  new_device: {
    subject: "new sign-in to your vault",
    body: "A new device signed in to your account.",
    ifNotYou: "open {origin} on a trusted device, go to Settings → Devices, revoke it, and change your master password.",
  },
  recovered: {
    subject: "your account was recovered",
    body: "Your account was recovered with the Recovery Kit. All other devices were signed out and two-factor was reset.",
    ifNotYou: "contact your instance admin immediately.",
  },
  refresh_reuse: {
    subject: "a device session was stopped (possible token theft)",
    body: "An old session token of one of your devices was used again, which means someone may have copied it. That session was ended.",
    ifNotYou: "sign in again on that device, review Settings → Devices and Activity, and change your master password.",
  },
  twofa_disabled: {
    subject: "two-factor authentication was turned off",
    body: "Two-factor authentication was turned off for your account.",
    ifNotYou: "sign in on a trusted device, turn two-factor back on and change your master password.",
  },
  recovery_changed: {
    subject: "your Recovery Kit was replaced",
    body: "A new Recovery Kit was created for your account; the previous one no longer works.",
    ifNotYou: "sign in on a trusted device, create a new Recovery Kit and change your master password.",
  },
  password_changed: {
    subject: "your master password was changed",
    body: "The master password of your account was changed and all other sessions were signed out.",
    ifNotYou: "use your Recovery Kit right away and contact your instance admin.",
  },
  device_revoked: {
    subject: "a device was removed from your account",
    body: "A device was revoked and can no longer sign in to your account.",
    ifNotYou: "sign in on a trusted device, review Settings → Devices and change your master password.",
  },
  account_disabled: {
    subject: "your account was disabled",
    body: "An administrator disabled your account. Your devices were signed out.",
    ifNotYou: "contact your instance admin.",
  },
  pin_erased: {
    subject: "PIN unlock was turned off after wrong attempts",
    body: "Someone typed a wrong PIN too many times on one of your devices, so its PIN was erased. That device now needs the master password.",
    ifNotYou: "if that device is out of your hands, open {origin} on a trusted device, go to Settings → Devices and revoke it.",
  },
  made_admin: {
    subject: "you are now an administrator",
    body: "An owner made your account an administrator of this instance.",
    ifNotYou: "contact your instance owner.",
  },
};

/** Fire-and-forget security e-mail to a user (by id or address). Never blocks or fails the request. */
export function alertUser(
  c: Context<HonoEnv>,
  who: { userId?: string; email?: string },
  kind: AlertKind,
  facts: Record<string, string> = {},
): void {
  const t = TEMPLATES[kind];
  const name = instanceName(c.env);
  const origin = c.env.INSTANCE_ORIGIN;
  c.executionCtx.waitUntil(
    (async () => {
      const to =
        who.email ??
        (await c.env.DB.prepare("SELECT email FROM users WHERE id = ?")
          .bind(who.userId ?? "")
          .first<string>("email"));
      if (!to) return;
      const lines = [
        `${t.body}`,
        "",
        `Account: ${to}`,
        ...Object.entries(facts).map(([k, v]) => `${k}: ${v}`),
        `When: ${new Date().toUTCString()}`,
        "",
        `If this wasn't you, ${t.ifNotYou.replace("{origin}", origin)}`,
      ];
      await sendAlert(c.env, to, `${name}: ${t.subject}`, lines.join("\n"));
    })().catch(() => {}),
  );
}
