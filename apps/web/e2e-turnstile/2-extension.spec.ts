// Extension popup login against the real Turnstile widget (Cloudflare test keys). The popup is a
// chrome-extension:// page (no remote scripts allowed) that frames the challenge page, an https
// (here: local http) origin of its own, which renders the widget.
import { chromium, expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test.skip(process.env.PW_TURNSTILE !== "1", "needs PW_TURNSTILE=1 and internet access to challenges.cloudflare.com");

const EXT = resolve(import.meta.dirname, "../../extension/.output/e2e/chrome-mv3");
const CHALLENGE = "http://localhost:8795";
const EMAIL = "turnstile-owner@example.com";
// Throwaway account created by 1-vault.spec.ts on the fresh local instance of this run.
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const PASSWORD = "turnstile master password";

test("extension popup: login passes the bot check framed from the challenge origin", async ({ baseURL, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright loads unpacked extensions in Chromium only");
  const { secretKey } = JSON.parse(readFileSync(join(process.env.PP_TURNSTILE_DIR!, "owner.json"), "utf8")) as { secretKey: string };
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "pp-ext-turnstile-")), {
    channel: "chromium",
    headless: true,
    locale: "en-US",
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--lang=en-US"],
  });
  try {
    let [sw] = ctx.serviceWorkers();
    sw ??= await ctx.waitForEvent("serviceworker");
    const extId = new URL(sw.url()).host;
    const popup = await ctx.newPage();
    const urls: string[] = [];
    popup.on("request", (r) => urls.push(r.url()));
    const violations: string[] = [];
    popup.on("console", (m) => {
      if (/Content Security Policy|Refused to (frame|load|execute)/i.test(m.text())) violations.push(m.text());
    });
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await popup.getByPlaceholder("https://pass.example.com").fill(baseURL!);
    await popup.getByRole("button", { name: "Continue" }).click();
    await popup.getByPlaceholder("E-mail").fill(EMAIL);
    await popup.getByPlaceholder("Master password").fill(PASSWORD);
    await popup.getByPlaceholder("Secret Key (PP1-…)").fill(secretKey);
    await popup.getByRole("button", { name: "Log in" }).click();
    await expect(popup.getByPlaceholder("Search")).toBeVisible({ timeout: 90_000 });
    // The check ran in our frame, with the extension page as the parent that got the token.
    const page = urls.find((u) => u.startsWith(`${CHALLENGE}/?action=login&parent=`));
    expect(page, "challenge page framed by the popup").toBeTruthy();
    expect(new URL(page!).searchParams.get("parent")).toBe(`chrome-extension://${extId}`);
    expect(urls.some((u) => u.startsWith("https://challenges.cloudflare.com/turnstile/v0/"))).toBe(true);
    expect(urls.some((u) => u.startsWith("https://challenges.cloudflare.com/cdn-cgi/challenge-platform/"))).toBe(true);
    expect(violations).toEqual([]);
  } finally {
    await ctx.close();
  }
});
