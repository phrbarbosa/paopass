// GET /instance `setup`: true only while BOOTSTRAP_TOKEN is set and no account exists, so the web
// vault can open on "Create account" for a fresh instance. Normal traffic must not cost a D1 read.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { app } from "../src/index.ts";
import type { AppEnv } from "../src/env.ts";
import { register } from "./client.ts";

/** The real D1 binding, counting the statements prepared through it. */
function countingDb() {
  const real = (env as unknown as AppEnv).DB;
  const counter = { n: 0 };
  const db = new Proxy(real, {
    get(target, prop) {
      if (prop === "prepare")
        return (sql: string) => {
          counter.n++;
          return target.prepare(sql);
        };
      const v = Reflect.get(target, prop) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  return { db, counter };
}

async function instance(overrides: Partial<AppEnv> = {}): Promise<{ setup: unknown; name: unknown }> {
  const ctx = createExecutionContext();
  const res = await app.fetch(new Request("https://pass.test/api/v1/instance"), { ...(env as unknown as AppEnv), ...overrides }, ctx);
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
  return res.json();
}

describe("GET /instance setup flag", () => {
  it("is false without a bootstrap token, and costs no D1 read", async () => {
    const { db, counter } = countingDb();
    expect((await instance({ BOOTSTRAP_TOKEN: "", DB: db })).setup).toBe(false);
    expect(counter.n).toBe(0);
  });

  it("is true while the token is set and nobody has signed up", async () => {
    const { db, counter } = countingDb();
    expect((await instance({ DB: db })).setup).toBe(true);
    expect((await instance({ DB: db })).setup).toBe(true);
    expect(counter.n).toBe(2);
  });

  it("stays false when D1 fails (the vault just opens on Sign in)", async () => {
    const broken = {
      prepare: () => {
        throw new Error("D1 down");
      },
    } as unknown as D1Database;
    expect((await instance({ DB: broken })).setup).toBe(false);
  });

  it("turns false once the owner exists, and then never queries D1 again", async () => {
    await register("owner@example.com", "instance setup owner password", { bootstrap: "test-bootstrap-token" });
    const { db, counter } = countingDb();
    expect((await instance({ DB: db })).setup).toBe(false);
    expect(counter.n).toBe(1);
    expect((await instance({ DB: db })).setup).toBe(false);
    expect(counter.n).toBe(1);
  });
});
