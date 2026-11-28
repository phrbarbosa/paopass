// WCAG 2.2 AA audit of the current screen with axe-core. Results are written to $AXE_OUT
// (one JSON per screen) and counted by scripts/ci/run.mjs; violations are also attached to the
// Playwright report. Set AXE_STRICT=1 to fail the test on any violation.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export async function audit(page: Page, screen: string): Promise<void> {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  const out = process.env.AXE_OUT;
  if (out)
    writeFileSync(
      join(out, `${screen.replace(/[^a-z0-9-]+/gi, "-")}.json`),
      JSON.stringify(
        {
          screen,
          url: page.url(),
          violations: r.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.length,
            targets: v.nodes.slice(0, 5).map((n) => n.target),
          })),
        },
        null,
        2,
      ),
    );
  if (process.env.AXE_STRICT) expect(r.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}
