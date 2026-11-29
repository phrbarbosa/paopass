// Web vault against the real Turnstile widget (Cloudflare test keys), framed from the challenge
// Worker on another origin, with the vault's production headers (CSP + Trusted Types + COEP).
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { watchCsp, watchErrors } from "../e2e/axe.ts";

test.skip(process.env.PW_TURNSTILE !== "1", "needs PW_TURNSTILE=1 and internet access to challenges.cloudflare.com");

const CHALLENGE = "http://localhost:8795";
const EMAIL = "turnstile-owner@example.com";
// Throwaway account on a fresh local instance created by the test run.
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const PASSWORD = "turnstile master password";
const STATE = () => join(process.env.PP_TURNSTILE_DIR!, "owner.json");

async function prepare(ctx: BrowserContext): Promise<Page> {
  await ctx.route("https://api.pwnedpasswords.com/**", (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "" }));
  await ctx.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  return ctx.newPage();
}

/** Every API call to `path`, with whether it carried a PP-Challenge token, and every frame URL. */
function record(page: Page, path: string) {
  const calls: { token: boolean; status?: number }[] = [];
  const frames: string[] = [];
  page.on("response", (r) => {
    if (new URL(r.url()).pathname === `/api/v1${path}`) calls.push({ token: !!r.request().headers()["pp-challenge"], status: r.status() });
  });
  // Frame navigations and requests from every frame (Playwright-Firefox does not report the URL of
  // the nested Turnstile frame, but its requests show up).
  page.on("framenavigated", (f) => frames.push(f.url()));
  page.on("request", (q) => frames.push(q.url()));
  return { calls, frames };
}

const sidebar = (p: Page) => p.getByRole("navigation", { name: "Main" });

async function signIn(p: Page, secretKey: string) {
  await p.goto("/");
  await p.getByLabel("E-mail", { exact: true }).fill(EMAIL);
  await p.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await p.getByLabel("Secret Key", { exact: true }).fill(secretKey);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Bot check passed in our cross-origin frame: the request was repeated with the widget's token. */
function expectChallengeSolved(r: ReturnType<typeof record>, action: string) {
  expect(r.calls).toEqual([
    { token: false, status: 403 },
    { token: true, status: expect.any(Number) },
  ]);
  expect(r.calls[1]!.status).toBeLessThan(400);
  expect(r.frames.some((u) => u.startsWith(`${CHALLENGE}/?action=${action}&parent=`))).toBe(true);
  // Turnstile itself: its script and its challenge frame.
  expect(r.frames.some((u) => u.startsWith("https://challenges.cloudflare.com/turnstile/v0/"))).toBe(true);
  expect(r.frames.some((u) => u.startsWith("https://challenges.cloudflare.com/cdn-cgi/challenge-platform/"))).toBe(true);
}

async function createSend(page: Page, text: string): Promise<string> {
  await sidebar(page).getByRole("link", { name: "Secure send" }).click();
  await page.getByLabel("What do you want to share?", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Create link" }).click();
  return (await page.getByTestId("send-link").innerText()).trim().replace(/^https?:\/\/[^/]+/, "");
}

async function openSendAsGuest(browser: import("@playwright/test").Browser, link: string, text: string) {
  const guestCtx = await browser.newContext();
  const guest = await prepare(guestCtx);
  const csp = watchCsp(guest);
  const r = record(guest, `/public/sends/${link.split("#")[1]!.split(".")[0]}/open`);
  await guest.goto(link);
  await guest.getByRole("button", { name: "Reveal" }).click();
  await expect(guest.getByText(text).first()).toBeVisible({ timeout: 60_000 });
  expectChallengeSolved(r, "send");
  expect(csp, "CSP violations on the public Send page").toEqual([]);
  await guestCtx.close();
}

test("sign-up, cancel, sign-in and Send pass the bot check framed from the challenge origin", async ({
  page,
  context,
  browser,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "creates the account; Firefox reuses it below");
  await prepare(context);
  const csp = watchCsp(page);
  const errors = watchErrors(page);
  const res = await page.goto("/");
  // Production headers stay: COEP require-corp, and frame-src names only the challenge origin.
  expect(res!.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(res!.headers()["content-security-policy"]).toContain(`frame-src ${CHALLENGE}; frame-ancestors 'none'`);
  expect(res!.headers()["content-security-policy"]).toContain("require-trusted-types-for 'script'");
  const instance = await (await page.request.get("/api/v1/instance")).json();
  expect(instance.features.challenge).toBe(CHALLENGE);

  // ---- sign-up with the setup token: register/start asks for the check
  const reg = record(page, "/auth/register/start");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("E-mail", { exact: true }).fill(EMAIL);
  await page.getByLabel("This is the first account on this server").check();
  await page.getByLabel("Setup token", { exact: true }).fill("e2e-bootstrap");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm master password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Save your Emergency Kit" })).toBeVisible({ timeout: 90_000 });
  expectChallengeSolved(reg, "register");
  const secretKey = (await page.getByTestId("secret-key").innerText()).trim();
  writeFileSync(STATE(), JSON.stringify({ secretKey }));
  await page.getByLabel("I saved my Secret Key somewhere safe").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(sidebar(page)).toBeVisible({ timeout: 60_000 });

  // ---- cancelling the check (widget unreachable) gives a friendly message, no request is retried
  const blockedCtx = await browser.newContext();
  await blockedCtx.route("https://challenges.cloudflare.com/**", (r) => r.abort());
  const blocked = await prepare(blockedCtx);
  const tries = record(blocked, "/auth/login/start");
  await signIn(blocked, secretKey);
  const dlg = blocked.getByRole("dialog", { name: "Security check" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText("The check didn't work. Try again, or cancel and try later.")).toBeVisible({ timeout: 30_000 });
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(blocked.getByText("The security check was cancelled. Try again when you're ready.")).toBeVisible();
  expect(tries.calls).toEqual([{ token: false, status: 403 }]);
  await blockedCtx.close();

  // ---- sign-in on a new device
  const devCtx = await browser.newContext();
  const dev = await prepare(devCtx);
  const devCsp = watchCsp(dev);
  const login = record(dev, "/auth/login/start");
  await signIn(dev, secretKey);
  await expect(sidebar(dev)).toBeVisible({ timeout: 90_000 });
  expectChallengeSolved(login, "login");
  expect(devCsp, "CSP violations while signing in").toEqual([]);
  await devCtx.close();

  // ---- a Send opened by someone without an account
  const link = await createSend(page, "chromium wifi: pao-de-queijo");
  await openSendAsGuest(browser, link, "chromium wifi: pao-de-queijo");

  expect(csp, "CSP / Trusted Types violations in the vault").toEqual([]);
  expect(errors).toEqual([]);
});

test("Firefox: sign-in and Send pass the bot check under COEP", async ({ page, context, browser, browserName }) => {
  test.skip(browserName !== "firefox", "Firefox only");
  const { secretKey } = JSON.parse(readFileSync(STATE(), "utf8")) as { secretKey: string };
  await prepare(context);
  const csp = watchCsp(page);
  const login = record(page, "/auth/login/start");
  await signIn(page, secretKey);
  await expect(sidebar(page)).toBeVisible({ timeout: 90_000 });
  expectChallengeSolved(login, "login");
  const link = await createSend(page, "firefox wifi: pao-de-queijo");
  await openSendAsGuest(browser, link, "firefox wifi: pao-de-queijo");
  expect(csp, "CSP / Trusted Types violations in the vault").toEqual([]);
});
