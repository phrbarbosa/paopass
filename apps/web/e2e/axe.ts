// WCAG 2.2 AA audit of the current screen with axe-core, plus a CSP-violation watcher.
// Results go to $AXE_OUT (one JSON per screen) and are counted by scripts/ci/run.mjs.
// AXE_STRICT=1 makes any violation fail the test.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export async function audit(page: Page, screen: string): Promise<void> {
  await page.waitForTimeout(150); // let entry animations settle
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  const out = process.env.AXE_OUT;
  const violations = r.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.length,
    targets: v.nodes.slice(0, 5).map((n) => n.target),
  }));
  if (out)
    writeFileSync(
      join(out, `${screen.replace(/[^a-z0-9-]+/gi, "-")}.json`),
      JSON.stringify({ screen, url: page.url(), violations }, null, 2),
    );
  if (process.env.AXE_STRICT) expect(violations, `axe on ${screen}`).toEqual([]);
}

/** Collect Content-Security-Policy / Trusted Types violations reported by the page. */
export function watchCsp(page: Page): string[] {
  const seen: string[] = [];
  page.on("console", (m) => {
    const t = m.text();
    if (/Content Security Policy|Trusted Type|Refused to (apply|load|execute|connect)/i.test(t)) seen.push(t);
  });
  page.on("pageerror", (e) => {
    if (/TrustedHTML|Trusted Type/i.test(e.message)) seen.push(e.message);
  });
  return seen;
}

/** Collect uncaught page errors (any is a bug). Also printed as they happen. */
export function watchErrors(page: Page): string[] {
  const seen: string[] = [];
  page.on("pageerror", (e) => {
    seen.push(`${e.name}: ${e.message}`);
    console.log(`[pageerror] ${e.name}: ${e.message}\n${e.stack ?? ""}`);
  });
  return seen;
}
