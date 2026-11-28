/**
 * Security alerts by e-mail through the send_email binding. On the free plan Cloudflare only
 * delivers to *verified* destination addresses, which is why every member's e-mail must be
 * verified in Email Routing (see docs/self-host.md). Failures never block a login.
 */
import type { AppEnv } from "../env.ts";
import { instanceName } from "./config.ts";

function encodeHeader(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`;
}

export function buildMime(from: string, to: string, subject: string, text: string, fromName = "PaoPass"): string {
  const id = `<${crypto.randomUUID()}@${from.split("@")[1]}>`;
  const body = btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/.{76}/g, "$&\r\n");
  return [
    `From: ${encodeHeader(fromName.replace(/[\r\n"<>]/g, "").trim() || "PaoPass")} <${from}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject.replace(/[\r\n]/g, " "))}`,
    `Message-ID: ${id}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
}

export async function sendAlert(env: AppEnv, to: string, subject: string, text: string): Promise<boolean> {
  const from = (env.ALERT_FROM ?? "").trim();
  const mailer = (env as unknown as { MAILER?: SendEmail }).MAILER;
  if (!from || !mailer) return false;
  try {
    const { EmailMessage } = await import("cloudflare:email");
    await mailer.send(new EmailMessage(from, to, buildMime(from, to, subject, text, instanceName(env))));
    return true;
  } catch (e) {
    console.warn("alert e-mail not sent", String(e));
    return false;
  }
}
