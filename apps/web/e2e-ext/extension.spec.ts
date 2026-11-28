import { chromium, expect, test, type BrowserContext, type Frame, type Locator, type Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Test build (playwright.ext.config.ts): identical to the shipped one except for a 3 s
// clipboard timer, compiled in with WXT_CLIP_CLEAR_MS and written to its own directory.
const EXT = resolve(import.meta.dirname, "../../extension/.output/e2e/chrome-mv3");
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

/** Same form with roomy fields, so the in-page icon has a predictable position. */
const ROOMY_PAGE = `<!doctype html><title>Login</title>
<style>input{display:block;width:280px;height:36px;margin:8px 16px;font-size:16px}</style>
<form onsubmit="event.preventDefault(); document.title='submitted'">
  <input name="email" autocomplete="username" placeholder="Email">
  <input name="pw" type="password" autocomplete="current-password" placeholder="Password">
  <button type="submit">Sign in</button>
</form>`;

const SIGNUP_PAGE = `<!doctype html><title>Sign up</title>
<style>input{display:block;width:280px;height:36px;margin:8px 16px;font-size:16px}</style>
<form onsubmit="event.preventDefault()">
  <input name="email" type="email" autocomplete="email">
  <input name="pw" type="password" autocomplete="new-password">
  <input name="pw2" type="password" autocomplete="new-password">
  <button type="submit">Create account</button>
</form>`;

const FORM = `<form><input name="email" autocomplete="username"><input name="pw" type="password" autocomplete="current-password"><button>Sign in</button></form>`;
/** Credential-harvesting tricks: the fields exist and are "displayed", but the user cannot see them. */
const HIDDEN_PAGES: Record<string, string> = {
  "/transparent": `<!doctype html><p>Hi</p><div style="opacity:0.05">${FORM}</div>`,
  "/clipped": `<!doctype html><p>Hi</p><div style="height:1px;overflow:hidden">${FORM}</div>`,
  "/offscreen": `<!doctype html><p>Hi</p><div style="position:absolute;left:-9999px;top:0">${FORM}</div>`,
  "/covered": `<!doctype html><p>Hi</p><div style="position:relative">${FORM}<div style="position:absolute;inset:0;background:#fff"></div></div>`,
  "/clip-path": `<!doctype html><p>Hi</p><div style="clip-path:inset(50%)">${FORM}</div>`,
};

let ctx: BrowserContext;
let extId: string;
let popup: Page;
let itemId: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "pp-ext-profile-")), {
    channel: "chromium",
    headless: true,
    // The extension UI follows the browser language; the assertions below are in English.
    locale: "en-US",
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--lang=en-US"],
  });
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent("serviceworker");
  extId = new URL(sw.url()).host;
  await ctx.route("https://login.test/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    const body = HIDDEN_PAGES[path] ?? (path === "/roomy" ? ROOMY_PAGE : path === "/signup" ? SIGNUP_PAGE : LOGIN_PAGE);
    return r.fulfill({ contentType: "text/html", body });
  });
  await ctx.route("https://login.test.evil.example/**", (r) => r.fulfill({ contentType: "text/html", body: LOGIN_PAGE }));
  // A hostile page that embeds the real login page in an iframe.
  await ctx.route("https://evil.example/**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Evil</title><h1>Win a prize</h1><iframe src="https://login.test/roomy" width="460" height="360"></iframe>`,
    }),
  );
});
test.afterAll(() => ctx?.close());

async function rpc(page: Page, m: unknown): Promise<any> {
  return page.evaluate(async (msg) => chrome.runtime.sendMessage(msg), m);
}

async function tabFor(prefix: string): Promise<chrome.tabs.Tab> {
  const tabs = await popup.evaluate(async () => chrome.tabs.query({}));
  return tabs.find((t: chrome.tabs.Tab) => t.url?.startsWith(prefix))!;
}

/** Our in-page menu is an iframe of the extension page inline.html (inside a closed shadow root). */
async function inlineMenu(page: Page): Promise<Frame> {
  let menu: Frame | undefined;
  await expect
    .poll(() => (menu = page.frames().find((f) => f.url().includes("/inline.html"))) !== undefined, { timeout: 10_000 })
    .toBe(true);
  return menu!;
}

/** Focus a field and click the PaoPass icon drawn inside its right edge (closed shadow root). */
async function clickIcon(page: Page, field: Locator) {
  await field.click();
  const b = (await field.boundingBox())!;
  const size = Math.min(22, Math.max(16, b.height - 8));
  await page.mouse.click(b.x + b.width - 6 - size / 2, b.y + b.height / 2);
}

test("extension logs in, fills only matching sites, and offers to save new logins", async ({ baseURL }) => {
  // ---- create the account and a login item in the web vault
  const web = await ctx.newPage();
  await web.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await web.goto(baseURL!);
  await web.route("https://api.pwnedpasswords.com/**", (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "" }));
  await web.getByRole("tab", { name: "Create account" }).click();
  await web.getByLabel("E-mail", { exact: true }).fill(EMAIL);
  await web.getByText("This is the first account on this server").click();
  await web.getByLabel("Setup token", { exact: true }).fill("e2e-bootstrap");
  await web.getByRole("button", { name: "Continue" }).click();
  await web.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await web.getByLabel("Confirm master password", { exact: true }).fill(PASSWORD);
  await web.getByRole("button", { name: "Continue" }).click();
  await web.getByRole("button", { name: "Create account" }).click();
  await expect(web.getByTestId("secret-key")).toBeVisible({ timeout: 60_000 });
  const secretKey = (await web.getByTestId("secret-key").innerText()).trim();
  await web.getByLabel("I saved my Secret Key somewhere safe").check();
  await web.getByRole("button", { name: "Continue" }).click();
  await web.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "New item" }).click();
  await web.getByLabel("Title", { exact: true }).fill("Login Test");
  await web.getByLabel("Username", { exact: true }).fill("alice@example.com");
  await web.getByLabel("Password", { exact: true }).fill("s3cr3t-pass");
  await web.getByLabel("Website 1", { exact: true }).fill("https://login.test");
  await web.getByRole("button", { name: "Save" }).first().click();
  await expect(web.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(web.getByRole("heading", { level: 2, name: "Login Test" })).toBeVisible();

  // ---- configure and log in through the popup UI
  popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.getByPlaceholder("https://pass.example.com").fill(baseURL!);
  await popup.getByRole("button", { name: "Continue" }).click();
  await popup.getByPlaceholder("E-mail").fill(EMAIL);
  await popup.getByPlaceholder("Master password").fill(PASSWORD);
  await popup.getByPlaceholder("Secret Key (PP1-…)").fill(secretKey);
  await popup.getByRole("button", { name: "Log in" }).click();
  await expect(popup.getByPlaceholder("Search")).toBeVisible({ timeout: 60_000 });
  await expect(popup.getByText("Login Test")).toBeVisible();
  // The connected instance is always shown (anti-phishing), as text.
  await expect(popup.getByText(new URL(baseURL!).hostname, { exact: true })).toBeVisible();

  // ---- fill on the matching site
  const site = await ctx.newPage();
  await site.goto("https://login.test/signin");
  const siteTab = await tabFor("https://login.test/");
  const list = await rpc(popup, { t: "list", tabUrl: siteTab.url });
  const item = list.data.find((i: any) => i.title === "Login Test");
  itemId = item.id;
  expect(item.matches).toBe(true);
  expect(await rpc(popup, { t: "fill", id: item.id, tabId: siteTab.id })).toEqual({ ok: true, data: true });
  await expect(site.locator("input[name=email]")).toHaveValue("alice@example.com");
  await expect(site.locator("input[name=pw]")).toHaveValue("s3cr3t-pass");

  // ---- a look-alike domain gets nothing
  const evil = await ctx.newPage();
  await evil.goto("https://login.test.evil.example/");
  const evilTab = await tabFor("https://login.test.evil.example/");
  const r = await rpc(popup, { t: "fill", id: item.id, tabId: evilTab.id });
  expect(r.ok).toBe(false);
  await expect(evil.locator("input[name=pw]")).toHaveValue("");
  await evil.close();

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
  await site.close();

  // ---- the service worker can be suspended: lock state survives via storage.session
  expect((await rpc(popup, { t: "lock" })).data.state).toBe("locked");
  expect((await rpc(popup, { t: "list" })).ok).toBe(false);
  expect((await rpc(popup, { t: "unlock", password: PASSWORD })).data.state).toBe("unlocked");
});

test("malformed messages are rejected by the per-type guards", async () => {
  expect((await rpc(popup, { t: "item" })).ok).toBe(false);
  expect((await rpc(popup, { t: "status", extra: 1 })).ok).toBe(false);
  expect((await rpc(popup, { t: "bogus" })).ok).toBe(false);
});

test("inline icon opens a menu of matching logins; choosing one fills", async () => {
  const page = await ctx.newPage();
  await page.goto("https://login.test/roomy");
  await clickIcon(page, page.locator("input[name=email]"));
  const menu = await inlineMenu(page);
  await menu.getByRole("menuitem", { name: /Login Test/ }).click();
  await expect(page.locator("input[name=email]")).toHaveValue("alice@example.com");
  await expect(page.locator("input[name=pw]")).toHaveValue("a-brand-new-password");
  // The menu closes after filling.
  await expect.poll(() => page.frames().some((f) => f.url().includes("/inline.html"))).toBe(false);
  await page.close();
});

test("on a sign-up form the menu offers a generated password and fills both fields", async () => {
  const page = await ctx.newPage();
  await page.goto("https://login.test/signup");
  await clickIcon(page, page.locator("input[name=pw]"));
  const menu = await inlineMenu(page);
  await expect(menu.getByRole("menuitem", { name: /Create an e-mail alias/ })).toHaveCount(0); // not an e-mail field
  await menu.getByRole("menuitem", { name: /Use a generated password/ }).click();
  await expect(page.locator("input[name=pw]")).toHaveValue(/^.{20}$/);
  const pw = await page.locator("input[name=pw]").inputValue();
  await expect(page.locator("input[name=pw2]")).toHaveValue(pw);
  // The e-mail field of the same form offers an alias.
  await clickIcon(page, page.locator("input[name=email]"));
  await expect((await inlineMenu(page)).getByRole("menuitem", { name: /Create an e-mail alias/ })).toBeVisible();
  await page.close();
});

test("the inline menu closes when the page covers it or changes its opacity", async () => {
  const menuOpen = (page: Page) => page.frames().some((f) => f.url().includes("/inline.html"));
  const page = await ctx.newPage();
  await page.goto("https://login.test/roomy");

  // An element appended after our host (so drawn above it) over the whole viewport.
  await clickIcon(page, page.locator("input[name=email]"));
  await inlineMenu(page);
  await page.evaluate(() => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(255,255,255,.01)";
    document.documentElement.appendChild(d);
    setTimeout(() => d.remove(), 300);
  });
  await expect.poll(() => menuOpen(page)).toBe(false);

  // Fading the whole page (and our UI with it).
  await page.waitForTimeout(400);
  await clickIcon(page, page.locator("input[name=email]"));
  await inlineMenu(page);
  await page.evaluate(() => (document.documentElement.style.opacity = "0.3"));
  await expect.poll(() => menuOpen(page)).toBe(false);
  await page.close();
});

test("hidden, clipped, off-screen and covered fields are never filled", async () => {
  for (const path of Object.keys(HIDDEN_PAGES)) {
    const page = await ctx.newPage();
    await page.goto(`https://login.test${path}`);
    const tab = await tabFor(`https://login.test${path}`);
    const r = await rpc(popup, { t: "fill", id: itemId, tabId: tab.id });
    // The page matches the login (policy allows it); the fields themselves are refused.
    expect(r, path).toEqual({ ok: false, error: "err.noForm" });
    await expect(page.locator("input[name=pw]"), path).toHaveValue("");
    await expect(page.locator("input[name=email]"), path).toHaveValue("");
    await page.close();
  }
});

test("a matching iframe inside another site is not filled without confirmation", async () => {
  const page = await ctx.newPage();
  await page.goto("https://evil.example/");
  const frame = page.frameLocator("iframe");
  await expect(frame.locator("input[name=pw]")).toBeVisible();
  const tab = await tabFor("https://evil.example/");

  // Popup / shortcut path: the background answers "confirm" and sends nothing.
  const r = await rpc(popup, { t: "fill", id: itemId, tabId: tab.id });
  expect(r).toMatchObject({ ok: true, data: { confirm: { reason: "crossSite", frameHost: "login.test", topHost: "evil.example" } } });
  await expect(frame.locator("input[name=pw]")).toHaveValue("");

  // Inline path: choosing the login asks first; only "Fill anyway" fills.
  await clickIcon(page, frame.locator("input[name=email]"));
  const menu = await inlineMenu(page);
  await menu.getByRole("menuitem", { name: /Login Test/ }).click();
  await expect(menu.getByText("embedded in a page from evil.example")).toBeVisible();
  await expect(frame.locator("input[name=pw]")).toHaveValue("");
  await menu.getByRole("button", { name: "Fill anyway" }).click();
  await expect(frame.locator("input[name=pw]")).toHaveValue("a-brand-new-password");
  await page.close();
});

test("after a login submit, the page shows a Save login prompt", async () => {
  const page = await ctx.newPage();
  await page.goto("https://login.test/roomy");
  await page.locator("input[name=email]").fill("bob@example.com");
  await page.locator("input[name=pw]").fill("bob-has-a-new-account");
  await page.getByRole("button", { name: "Sign in" }).click();
  const prompt = await inlineMenu(page);
  await expect(prompt.getByText("Save this login to PaoPass?")).toBeVisible();
  await expect(prompt.getByText("bob@example.com")).toBeVisible();
  // The badge stays as a fallback until the user answers.
  const tab = await tabFor("https://login.test/roomy");
  expect(await popup.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tab.id)).toBe("+");
  await prompt.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => page.frames().some((f) => f.url().includes("/inline.html"))).toBe(false);
  const list = await rpc(popup, { t: "list", tabUrl: "https://login.test/" });
  expect(list.data.find((i: any) => i.subtitle === "bob@example.com")).toMatchObject({ matches: true, title: "login.test" });
  expect(await popup.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tab.id)).toBe("");
  await page.close();
});

test("copied secrets are cleared from the clipboard by the background", async () => {
  const page = await ctx.newPage();
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://login.test" });
  await page.goto("https://login.test/signin");
  await page.bringToFront();
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  const r = await rpc(popup, { t: "copy", text: "e2e-clipboard-secret" });
  // Shipped builds clear after 30 s; this test build was compiled with 3 s.
  expect(r).toEqual({ ok: true, data: { clearsInMs: 3000 } });
  await expect.poll(read).toBe("e2e-clipboard-secret");
  await expect.poll(read, { timeout: 15_000 }).toBe("");
  await page.close();
});
