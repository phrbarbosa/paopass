import { Hono } from "hono";
import type { HonoEnv } from "../env.ts";
import { MIN_CLIENT, VERSION, configProblem, instanceName, requireTwoFactor, securityContact } from "../lib/config.ts";
import { aliasDomain } from "./aliases.ts";
import { filesBucket } from "./attachments.ts";

const SECURITY_TXT_TTL_MS = 180 * 24 * 3600 * 1000;
const POLICY_URL = "https://github.com/phrbarbosa/paopass/blob/main/SECURITY.md";

export const meta = new Hono<HonoEnv>();

meta.get("/health", (c) => (configProblem(c.env) ? c.json({ ok: false }, 503) : c.json({ ok: true })));

meta.get("/instance", (c) =>
  c.json({
    name: instanceName(c.env),
    version: VERSION,
    features: {
      aliases: !!aliasDomain(c.env),
      attachments: !!filesBucket(c.env),
      sends: true,
      webauthn: true,
      require2fa: requireTwoFactor(c.env),
    },
    minClient: MIN_CLIENT,
  }),
);

/** RFC 9116 security.txt, served by the Worker so its Expires field never goes stale. */
export const wellKnown = new Hono<HonoEnv>();

wellKnown.get("/security.txt", (c) => {
  const lines = [
    `Contact: ${securityContact(c.env)}`,
    `Expires: ${new Date(Date.now() + SECURITY_TXT_TTL_MS).toISOString().replace(/\.\d{3}Z$/, "Z")}`,
    `Policy: ${POLICY_URL}`,
    `Canonical: ${new URL("/.well-known/security.txt", c.env.INSTANCE_ORIGIN).href}`,
    "Preferred-Languages: en, pt",
  ];
  return c.text(lines.join("\n") + "\n", 200, { "Content-Type": "text/plain; charset=utf-8" });
});
