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

const ROOMY = `<style>input{display:block;width:280px;height:36px;margin:8px 16px;font-size:16px}</style>`;
/** Other pages on login.test. Identity data below is made up for the test. */
const PAGES: Record<string, string> = {
  // A visible name field next to fields the user cannot see or that are far away.
  "/identity": `<!doctype html><title>Checkout</title>${ROOMY}
<form onsubmit="event.preventDefault()">
  <input name="fullname" autocomplete="name">
  <input name="phone" autocomplete="tel" style="opacity:.3">
  <input name="mail" autocomplete="email" style="color:transparent">
  <input name="street" autocomplete="address-line1" style="width:4px;height:4px;padding:0;border:0">
  <input name="cc" autocomplete="cc-number" style="opacity:.1">
  <input name="zip" autocomplete="postal-code" style="margin-top:1400px">
</form>`,
  "/identity-ok": `<!doctype html><title>Checkout</title>${ROOMY}
<form onsubmit="event.preventDefault()">
  <input name="fullname" autocomplete="name">
  <input name="mail" autocomplete="email">
  <input name="phone" autocomplete="tel">
</form>`,
  // The same login form in the top frame and in a same-site iframe.
  "/framed": `<!doctype html><title>Framed</title>${FORM}<iframe src="https://login.test/roomy" width="460" height="300"></iframe>`,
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
    const body = HIDDEN_PAGES[path] ?? PAGES[path] ?? (path === "/roomy" ? ROOMY_PAGE : path === "/signup" ? SIGNUP_PAGE : LOGIN_PAGE);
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
  await web.getByLabel("This is the first account on this server").check();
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
  // An identity (made-up data) for the card / identity fill tests.
  await web.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "New item" }).click();
  await web.getByRole("radio", { name: "Identity" }).click();
  await web.getByLabel("Title", { exact: true }).fill("Test Identity");
  await web.getByLabel("Full name", { exact: true }).fill("Ada Example");
  await web.getByLabel("E-mail", { exact: true }).fill("ada@example.com");
  await web.getByLabel("Phone", { exact: true }).fill("+1 555 0100");
  await web.getByLabel("Address line 1", { exact: true }).fill("1 Test Street");
  await web.getByLabel("Postal code", { exact: true }).fill("00000");
  await web.getByRole("button", { name: "Save" }).first().click();
  await expect(web.getByRole("heading", { level: 2, name: "Test Identity" })).toBeVisible();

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

  // Darkening, blurring, shrinking, zooming or blending the page (and our UI with it).
  for (const effect of ["filter:brightness(0)", "filter:blur(6px)", "transform:scale(0.97)", "zoom:0.5", "mix-blend-mode:multiply"]) {
    await page.goto("https://login.test/roomy");
    await clickIcon(page, page.locator("input[name=email]"));
    await inlineMenu(page);
    await page.evaluate((css) => document.documentElement.setAttribute("style", css), effect);
    await expect.poll(() => menuOpen(page), { message: effect }).toBe(false);
  }
  await page.close();
});

test("card / identity fills reach only visible fields near the chosen one, as listed in the menu", async () => {
  const page = await ctx.newPage();
  await page.goto("https://login.test/identity");
  await clickIcon(page, page.locator("input[name=fullname]"));
  const menu = await inlineMenu(page);
  const option = menu.getByRole("menuitem", { name: /Test Identity/ });
  // The faded phone, the transparent-text e-mail, the 4 px street and the far-away postal code
  // are not offered; the menu says what will be filled.
  await expect(option.locator("[data-fills]")).toHaveText("Fills: name");
  await option.click();
  await expect(page.locator("input[name=fullname]")).toHaveValue("Ada Example");
  for (const name of ["phone", "mail", "street", "cc", "zip"]) await expect(page.locator(`input[name=${name}]`), name).toHaveValue("");
  await page.close();

  const ok = await ctx.newPage();
  await ok.goto("https://login.test/identity-ok");
  await clickIcon(ok, ok.locator("input[name=fullname]"));
  const option2 = (await inlineMenu(ok)).getByRole("menuitem", { name: /Test Identity/ });
  await expect(option2.locator("[data-fills]")).toHaveText("Fills: name, e-mail, phone");
  await option2.click();
  await expect(ok.locator("input[name=fullname]")).toHaveValue("Ada Example");
  await expect(ok.locator("input[name=mail]")).toHaveValue("ada@example.com");
  await expect(ok.locator("input[name=phone]")).toHaveValue("+1 555 0100");
  await ok.close();
});

test("popup fills go to one frame: the one with the focused login field, else the top frame", async () => {
  const page = await ctx.newPage();
  await page.goto("https://login.test/framed");
  const frame = page.frameLocator("iframe");
  await expect(frame.locator("input[name=pw]")).toBeVisible();
  const tab = await tabFor("https://login.test/framed");

  expect(await rpc(popup, { t: "fill", id: itemId, tabId: tab.id })).toEqual({ ok: true, data: true });
  await expect(page.locator("input[name=pw]")).toHaveValue("a-brand-new-password");
  await expect(frame.locator("input[name=pw]")).toHaveValue("");

  await page.locator("input[name=pw]").fill("");
  await frame.locator("input[name=email]").focus();
  expect(await rpc(popup, { t: "fill", id: itemId, tabId: tab.id })).toEqual({ ok: true, data: true });
  await expect(frame.locator("input[name=pw]")).toHaveValue("a-brand-new-password");
  await expect(page.locator("input[name=pw]")).toHaveValue("");
  await page.close();
});

test("a page script cannot make the save prompt appear (no password-guess oracle)", async () => {
  const page = await ctx.newPage();
  await page.goto("https://login.test/roomy");
  const tab = await tabFor("https://login.test/roomy");
  const menuOpen = () => page.frames().some((f) => f.url().includes("/inline.html"));
  const pending = async () => (await rpc(popup, { t: "pendingSave", tabId: tab.id })).data;

  // Guesses written and submitted by script, in every way a page can.
  await page.evaluate(() => {
    const form = document.querySelector("form")!;
    const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]`)!;
    const put = (name: string, v: string) => (field(name).value = v);
    put("email", "alice@example.com");
    put("pw", "guess-1");
    form.requestSubmit();
    put("pw", "guess-2");
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    put("pw", "guess-3");
    document.querySelector("button")!.click();
    put("pw", "guess-4");
    field("pw").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  // The user types and submits, but the page swaps the password just before.
  await page.locator("input[name=pw]").fill("typed-by-the-user");
  await page.evaluate(() => (document.querySelector<HTMLInputElement>("input[name=pw]")!.value = "guess-5"));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(1_500);
  expect(await pending()).toBeNull();
  expect(menuOpen()).toBe(false);

  // What the user really typed and submitted is offered.
  await page.locator("input[name=pw]").fill("typed-by-the-user");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect.poll(pending, { timeout: 10_000 }).toMatchObject({ password: "typed-by-the-user" });
  await inlineMenu(page);
  expect((await rpc(popup, { t: "dismissPending", tabId: tab.id })).ok).toBe(true);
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

test("the popup puts this site's logins first, covers subdomains, and links a related login", async () => {
  for (const host of ["https://portal.login.test/**", "https://*.acme.example/**"])
    await ctx.route(host, (r) => r.fulfill({ contentType: "text/html", body: LOGIN_PAGE }));
  // A login saved for login.test is offered on any *.login.test page (default whole-domain rule).
  const sub = await ctx.newPage();
  await sub.goto("https://portal.login.test/signin");
  const subTab = await tabFor("https://portal.login.test/");
  let list = await rpc(popup, { t: "list", tabUrl: subTab.url });
  expect(list.data.find((i: any) => i.title === "Login Test")).toMatchObject({ matches: true });
  await sub.close();

  // A login without a website whose title names the site is suggested, not offered for filling.
  const created = await rpc(popup, { t: "createLogin", draft: { title: "Acme intranet", username: "ada", password: "acme-pass-1" } });
  expect(created.ok).toBe(true);
  const page = await ctx.newPage();
  await page.goto("https://intranet.acme.example/login");
  const tab = await tabFor("https://intranet.acme.example/");
  list = await rpc(popup, { t: "list", tabUrl: tab.url });
  expect(list.data.find((i: any) => i.title === "Acme intranet")).toMatchObject({ matches: false, related: true });
  expect((await rpc(popup, { t: "fill", id: created.data, tabId: tab.id })).ok).toBe(false);

  // The popup UI (opened for that tab) shows the suggestion; "Use here" links the site.
  const ui = await ctx.newPage();
  await ui.goto(`chrome-extension://${extId}/popup.html?tab=${tab.id}`);
  await expect(ui.getByText("Nothing saved for intranet.acme.example.")).toBeVisible({ timeout: 30_000 });
  await ui.getByRole("button", { name: "Use here" }).click();
  await expect(ui.getByRole("heading", { name: /This site/ })).toBeVisible();
  await expect(ui.locator(".list.site").getByText("Acme intranet")).toBeVisible();
  // A login without a website is linked to the whole domain at once (nothing else to compare).
  const linked = (await rpc(popup, { t: "item", id: created.data })).data;
  expect(linked.urls).toEqual([{ url: "https://intranet.acme.example" }]);
  // ...and, by the whole-domain rule, it now also matches other acme.example subdomains.
  list = await rpc(popup, { t: "list", tabUrl: "https://mail.acme.example/" });
  expect(list.data.find((i: any) => i.title === "Acme intranet")).toMatchObject({ matches: true });
  // A host-only rule set from the editor stops that.
  const upd = await rpc(popup, {
    t: "updateLogin",
    id: created.data,
    draft: { title: "Acme intranet", username: "ada", password: "acme-pass-1", url: "https://intranet.acme.example", match: "host" },
  });
  expect(upd.ok).toBe(true);
  list = await rpc(popup, { t: "list", tabUrl: "https://mail.acme.example/" });
  expect(list.data.find((i: any) => i.title === "Acme intranet")).toMatchObject({ matches: false });
  expect((await rpc(popup, { t: "linkSite", id: created.data, tabId: 999_999 })).ok).toBe(false);
  await ui.close();
  await page.close();
});

test("a look-alike site is never linked without a warning that names both domains", async () => {
  for (const host of ["https://bank.example/**", "https://bank.test/**", "http://bank.test/**", "https://bank.netlify.app/**"])
    await ctx.route(host, (r) => r.fulfill({ contentType: "text/html", body: LOGIN_PAGE }));
  const created = await rpc(popup, {
    t: "createLogin",
    draft: { title: "Bank", username: "ada", password: "bank-pass-1", url: "https://bank.example" },
  });
  expect(created.ok).toBe(true);
  const urls = async () => (await rpc(popup, { t: "item", id: created.data })).data.urls;

  // A free hosting subdomain with the same name is not even suggested.
  const hosted = await ctx.newPage();
  await hosted.goto("https://bank.netlify.app/login");
  const hostedTab = await tabFor("https://bank.netlify.app/");
  let list = await rpc(popup, { t: "list", tabUrl: hostedTab.url });
  expect(list.data.find((i: any) => i.title === "Bank")).toMatchObject({ matches: false, related: false });
  await hosted.close();

  // Same name under another suffix: suggested, but linking asks first and changes nothing.
  const page = await ctx.newPage();
  await page.goto("https://bank.test/login");
  const tab = await tabFor("https://bank.test/");
  list = await rpc(popup, { t: "list", tabUrl: tab.url });
  expect(list.data.find((i: any) => i.title === "Bank")).toMatchObject({ matches: false, related: true });
  const ask = await rpc(popup, { t: "linkSite", id: created.data, tabId: tab.id });
  expect(ask).toEqual({ ok: true, data: { confirm: { page: "bank.test", saved: ["bank.example"] } } });
  expect(await urls()).toEqual([{ url: "https://bank.example/" }]);

  // The popup shows both domains; Cancel is the default and keeps the login as it was.
  const ui = await ctx.newPage();
  await ui.goto(`chrome-extension://${extId}/popup.html?tab=${tab.id}`);
  await ui.getByRole("button", { name: "Use here" }).click();
  const dialog = ui.getByRole("alertdialog");
  await expect(dialog).toContainText("This login is saved for bank.example. This page is bank.test: a different site.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await urls()).toEqual([{ url: "https://bank.example/" }]);
  // Confirmed: linked to this host only, not to the whole look-alike domain.
  await ui.getByRole("button", { name: "Use here" }).click();
  await ui.getByRole("button", { name: "Yes, bank.test is genuine" }).click();
  await expect(ui.locator(".list.site").getByText("Bank")).toBeVisible();
  expect(await urls()).toEqual([{ url: "https://bank.example/" }, { url: "https://bank.test", match: "host" }]);
  list = await rpc(popup, { t: "list", tabUrl: "https://login.bank.test/" });
  expect(list.data.find((i: any) => i.title === "Bank")).toMatchObject({ matches: false });
  await ui.close();
  await page.close();

  // Plain http pages are never linked.
  const plain = await ctx.newPage();
  await plain.goto("http://bank.test/login");
  const plainTab = await tabFor("http://bank.test/");
  expect(await rpc(popup, { t: "linkSite", id: created.data, tabId: plainTab.id, confirm: true })).toEqual({
    ok: false,
    error: "err.linkHttp",
  });
  await plain.close();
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
