import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const EXT = resolve(import.meta.dirname, "../../extension/.output/chrome-mv3");
const EMAIL = "ext-owner@example.com";
// Throwaway account on a fresh local instance created by the test run.
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const PASSWORD = "extension master password";

const LOGIN_PAGE = `<!doctype html><title>Login</title>
<form id="f" onsubmit="event.preventDefault(); document.title='submitted'">
  <input name="email" autocomplete="username" placeholder="Email">
  <input name="pw" type="password" autocomplete="current-password" placeholder="Password">
  <button type="submit">Sign in</button>
</form>`;

let ctx: BrowserContext;
let extId: string;

test.beforeAll(async () => {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "pp-ext-profile-")), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent("serviceworker");
  extId = new URL(sw.url()).host;
  for (const host of ["https://login.test", "https://login.test.evil.example"]) {
    await ctx.route(`${host}/**`, (r) => r.fulfill({ contentType: "text/html", body: LOGIN_PAGE }));
  }
});
test.afterAll(() => ctx?.close());

async function rpc(popup: Page, m: unknown): Promise<any> {
  return popup.evaluate(async (msg) => chrome.runtime.sendMessage(msg), m);
}

test("extension logs in, fills only matching sites, and offers to save new logins", async ({ baseURL }) => {
  // ---- create the account and a login item in the web vault
  const web = await ctx.newPage();
  await web.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await web.goto(baseURL!);
  await web.getByRole("tab", { name: "Create account" }).click();
  await web.getByLabel("E-mail").fill(EMAIL);
  await web.getByText("First account on this server?").click();
  await web.getByRole("textbox", { name: "Bootstrap token" }).fill("e2e-bootstrap");
  await web.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await web.getByLabel("Confirm master password").fill(PASSWORD);
  await web.getByRole("button", { name: "Create account" }).click();
  await expect(web.locator(".secret-key")).toBeVisible({ timeout: 60_000 });
  const secretKey = (await web.locator(".secret-key").innerText()).trim();
  await web.getByLabel("I saved my Secret Key somewhere safe").check();
  await web.getByRole("button", { name: "Continue" }).click();
  await web.getByRole("button", { name: "+ New item" }).click();
  await web.getByLabel("Title").fill("Login Test");
  await web.getByLabel("Username").fill("alice@example.com");
  await web.getByRole("textbox", { name: "Password" }).fill("s3cr3t-pass");
  await web.getByPlaceholder("https://").first().fill("https://login.test");
  await web.getByRole("button", { name: "Save" }).click();
  await expect(web.getByRole("heading", { name: "Login Test" })).toBeVisible();

  // ---- configure and log in through the popup UI
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.getByPlaceholder("https://pass.example.com").fill(baseURL!);
  await popup.getByRole("button", { name: "Continue" }).click();
  await popup.getByPlaceholder("E-mail").fill(EMAIL);
  await popup.getByPlaceholder("Master password").fill(PASSWORD);
  await popup.getByPlaceholder("Secret Key (PP1-…)").fill(secretKey);
  await popup.getByRole("button", { name: "Log in" }).click();
  await expect(popup.getByPlaceholder("Search")).toBeVisible({ timeout: 60_000 });
  await expect(popup.getByText("Login Test")).toBeVisible();

  // ---- fill on the matching site
  const site = await ctx.newPage();
  await site.goto("https://login.test/signin");
  const tabs = await popup.evaluate(async () => chrome.tabs.query({}));
  const siteTab = tabs.find((t: chrome.tabs.Tab) => t.url?.startsWith("https://login.test/"))!;
  const list = await rpc(popup, { t: "list", tabUrl: siteTab.url });
  const item = list.data.find((i: any) => i.title === "Login Test");
  expect(item.matches).toBe(true);
  expect(await rpc(popup, { t: "fill", id: item.id, tabId: siteTab.id })).toEqual({ ok: true, data: true });
  await expect(site.locator("input[name=email]")).toHaveValue("alice@example.com");
  await expect(site.locator("input[name=pw]")).toHaveValue("s3cr3t-pass");

  // ---- a look-alike domain gets nothing
  const evil = await ctx.newPage();
  await evil.goto("https://login.test.evil.example/");
  const evilTab = (await popup.evaluate(async () => chrome.tabs.query({}))).find((t: chrome.tabs.Tab) => t.url?.includes("evil.example"))!;
  const r = await rpc(popup, { t: "fill", id: item.id, tabId: evilTab.id });
  expect(r.ok).toBe(false);
  await expect(evil.locator("input[name=pw]")).toHaveValue("");

  // ---- submitting new credentials on the site offers an update
  await site.locator("input[name=pw]").fill("a-brand-new-password");
  await site.getByRole("button", { name: "Sign in" }).click();
  await expect
    .poll(async () => (await rpc(popup, { t: "pendingSave", tabId: siteTab.id })).data, { timeout: 10_000 })
    .toMatchObject({
      username: "alice@example.com",
      password: "a-brand-new-password",
      existingId: item.id,
    });
  expect((await rpc(popup, { t: "savePending", tabId: siteTab.id })).ok).toBe(true);
  expect((await rpc(popup, { t: "item", id: item.id })).data.password).toBe("a-brand-new-password");

  // ---- the service worker can be suspended: lock state survives via storage.session
  expect((await rpc(popup, { t: "lock" })).data.state).toBe("locked");
  expect((await rpc(popup, { t: "list" })).ok).toBe(false);
  expect((await rpc(popup, { t: "unlock", password: PASSWORD })).data.state).toBe("unlocked");
});
