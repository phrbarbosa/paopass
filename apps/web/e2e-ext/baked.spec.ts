import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { formatSecretKey, formatSetupCode, randomBytes } from "@paopass/core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// An instance's own build (pnpm run provision-extension): the same test build as
// extension.spec.ts, with this test server baked in through PAOPASS_SERVER
// (playwright.ext.config.ts writes it to .output/e2e-baked).
const EXT = resolve(import.meta.dirname, "../../extension/.output/e2e-baked/chrome-mv3");

let ctx: BrowserContext;
let extId: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "pp-ext-baked-")), {
    channel: "chromium",
    headless: true,
    locale: "en-US",
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--lang=en-US"],
  });
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent("serviceworker");
  extId = new URL(sw.url()).host;
});
test.afterAll(() => ctx?.close());

test("on first install it opens the instance's next-steps page (nothing else is loaded from the server)", async ({ baseURL }) => {
  const want = `${new URL(baseURL!).origin}/extension?installed=1`;
  await expect.poll(() => ctx.pages().map((p) => p.url()), { timeout: 15_000 }).toContain(want);
  const page = ctx.pages().find((p) => p.url() === want)!;
  await expect(page.getByText("The extension is installed.")).toBeVisible();
  await page.close();
});

async function openPopup(): Promise<Page> {
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  return popup;
}

test("a build made for this instance skips the server step but shows the server and keeps Change server", async ({ baseURL }) => {
  const host = new URL(baseURL!).hostname;
  const popup = await openPopup();
  // Straight to the login form: the server came with the build, nobody typed it.
  await expect(async () => {
    await popup.reload();
    await expect(popup.getByRole("heading", { name: "Log in" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(popup.getByPlaceholder("https://pass.example.com")).toHaveCount(0);
  // Anti-phishing: the connected server is still shown, as text, above the form.
  await expect(popup.getByText(host, { exact: true })).toBeVisible();

  // A setup code for another server is refused in the Secret Key field: no silent switch.
  const other = formatSetupCode({
    origin: "https://other.example.org",
    email: "ana@example.com",
    secretKey: formatSecretKey(randomBytes(16)),
  });
  await popup.getByPlaceholder("Secret Key (PP1-…)").fill(other);
  await expect(popup.getByRole("alert")).toContainText("other.example.org");
  await expect(popup.getByPlaceholder("E-mail")).toHaveValue("");

  // Change server still works, and offers the instance the build was made for.
  await popup.getByRole("button", { name: "Change server" }).click();
  const field = popup.getByPlaceholder("https://pass.example.com");
  await expect(field).toHaveValue(new URL(baseURL!).origin);
  await expect(popup.getByText(`made for ${host}`)).toBeVisible();
  await field.fill("https://pass.example.invalid");
  await expect(field).toHaveValue("https://pass.example.invalid");
  await field.fill(new URL(baseURL!).origin);
  await popup.getByRole("button", { name: "Continue" }).click();
  await expect(popup.getByRole("heading", { name: "Log in" })).toBeVisible();
  await popup.close();
});
