import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { protonExport } from "../../../packages/core/test/fixtures/protonpass-export.ts";
import { parseTotp, totp } from "../../../packages/core/src/items/totp.ts";
import { audit, watchCsp, watchErrors } from "./axe.ts";
import { EXT_FILES, EXT_INDEX } from "./ext-fixture.ts";

const EMAIL = "e2e-owner@example.com";
// Throwaway accounts on a fresh local instance created by the test run.
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const PASSWORD = "e2e master password 123";
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const KID_PASSWORD = "kid master password 456";

/** Answer HIBP range queries locally (no external network in tests; nothing "breached"). */
async function prepare(ctx: BrowserContext) {
  await ctx.route("https://api.pwnedpasswords.com/**", (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "" }));
  await ctx.addInitScript(() => {
    if (!localStorage.getItem("paopass:lang")) localStorage.setItem("paopass:lang", "en");
  });
}

async function newPage(ctx: BrowserContext): Promise<Page> {
  await prepare(ctx);
  return ctx.newPage();
}

const sidebar = (p: Page) => p.getByRole("navigation", { name: "Main" });
async function waitVault(p: Page) {
  await expect(sidebar(p)).toBeVisible({ timeout: 60_000 });
}
const section = (p: Page, title: string) => p.locator("section", { has: p.getByRole("heading", { name: title, exact: true }) });

async function signup(p: Page, o: { email?: string; password: string; bootstrap?: string }) {
  if (o.email) await p.getByLabel("E-mail", { exact: true }).fill(o.email);
  if (o.bootstrap) {
    await p.getByLabel("This is the first account on this server").check();
    await p.getByLabel("Setup token", { exact: true }).fill(o.bootstrap);
  }
  await p.getByRole("button", { name: "Continue" }).click();
  await p.getByLabel("Master password", { exact: true }).fill(o.password);
  await p.getByLabel("Confirm master password", { exact: true }).fill(o.password);
  await p.getByRole("button", { name: "Continue" }).click();
  await expect(p.getByRole("heading", { name: "One more key, made for you" })).toBeVisible();
  await p.getByRole("button", { name: "Create account" }).click();
  await expect(p.getByRole("heading", { name: "Save your Emergency Kit" })).toBeVisible({ timeout: 60_000 });
}

async function signIn(p: Page, secretKey: string) {
  await p.goto("/");
  await p.getByLabel("E-mail", { exact: true }).fill(EMAIL);
  await p.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await p.getByLabel("Secret Key", { exact: true }).fill(secretKey);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Answer the "confirm with your master password" dialog of a sensitive action. */
async function stepUp(p: Page, confirmLabel = "Confirm", password = PASSWORD) {
  const dlg = p.getByRole("dialog");
  await dlg.getByLabel("Master password", { exact: true }).fill(password);
  await dlg.getByRole("button", { name: confirmLabel, exact: true }).click();
  await expect(dlg).toBeHidden();
}

/** Chrome DevTools virtual authenticator (platform passkey with user verification). */
async function virtualAuthenticator(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}

async function openItem(p: Page, query: string, name: RegExp) {
  await p.getByLabel("Search", { exact: true }).fill(query);
  await p.getByRole("link", { name }).first().click();
  await expect(p.getByRole("heading", { level: 2, name })).toBeVisible();
}

test("owner journey: sign-up, import, daily use, devices, sharing, 2FA, Send, recovery, appearance", async ({ page, browser, context }) => {
  await prepare(context);
  const csp = watchCsp(page);
  const errors = watchErrors(page);
  await page.goto("/");

  // ---- a fresh server (setup token set, no account) opens on Create account, first-account ticked
  await expect(page.getByRole("tab", { name: "Create account" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("This is the first account on this server")).toBeChecked();
  await expect(page.getByText("Set up this server")).toBeVisible();
  await expect(page.getByText("pnpm --filter @paopass/server run bootstrap")).toBeVisible();
  await audit(page, "sign-up-account");
  // Sign in explains where the Secret Key comes from and leads back to Create account.
  await page.getByRole("tab", { name: "Sign in" }).click();
  await expect(page.getByText(/Your Secret Key is created together with your account/)).toBeVisible();
  await audit(page, "welcome-sign-in");
  await page.getByRole("button", { name: "Create an account" }).click();

  // ---- create the owner account (3-step sign-up) with the setup token
  await signup(page, { email: EMAIL, password: PASSWORD, bootstrap: "e2e-bootstrap" });

  // ---- Emergency Kit with Secret Key and Recovery Key (created at sign-up)
  const secretKey = (await page.getByTestId("secret-key").innerText()).trim();
  expect(secretKey).toMatch(/^PP1-[0-9A-Z]{5}(-[0-9A-Z]{4,5}){5}$/);
  const recoveryKey = (await page.getByTestId("recovery-key").innerText()).trim();
  expect(recoveryKey).toMatch(/^PPR1(-[0-9A-Z]{5}){11}$/);
  await audit(page, "emergency-kit");
  const kit = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Emergency Kit" }).click();
  expect((await kit).suggestedFilename()).toBe("PaoPass-Emergency-Kit.html");
  await page.getByLabel("I saved my Secret Key somewhere safe").check();
  await page.getByRole("button", { name: "Continue" }).click();

  // ---- empty vault → guided import of a (synthetic) Proton Pass ZIP
  await expect(page.getByRole("heading", { name: "Welcome! Bring your passwords" })).toBeVisible({ timeout: 60_000 });
  await waitVault(page);
  // Right after sign-up: the browser extension is offered once.
  await expect(page.getByTestId("extension-offer").getByRole("link", { name: "Install the extension" })).toHaveAttribute(
    "href",
    "/extension",
  );
  await audit(page, "import");
  await page.getByTestId("extension-offer").getByRole("button", { name: "Not now" }).click();
  await expect(page.getByTestId("extension-offer")).toHaveCount(0);
  // Dismissed, the offer stays one click away in the sidebar's tools.
  await expect(sidebar(page).getByRole("link", { name: "Browser extension" })).toHaveAttribute("href", "/extension");
  // Import files repeat values (same title, same URL twice): the preview must still render
  // (a repeated value used as a Svelte list key throws).
  const login = { uris: [{ uri: "https://shop.example" }, { uri: "https://shop.example" }], fido2Credentials: [{}] };
  const bitwarden = { encrypted: false, items: [1, 2].map(() => ({ type: 1, name: "Shop", login })) };
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "bitwarden.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(bitwarden)) });
  await expect(page.getByText("2 notes about this import")).toBeVisible();
  const zip = zipSync({ "Proton Pass/data.json": strToU8(JSON.stringify(protonExport)) });
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "Proton Pass_export.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await expect(page.getByText("2 vaults")).toBeVisible();
  await audit(page, "import-preview");
  await page.getByRole("button", { name: "Import 8 items" }).click();
  await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "See my items" }).click();
  await expect(sidebar(page).getByRole("link", { name: /^Família/ })).toBeVisible();
  await audit(page, "items-list");

  // ---- search, open, reveal, TOTP, copy
  await openItem(page, "forum", /Example Forum/);
  await page.getByRole("button", { name: "Show Password" }).click();
  await expect(page.getByText("correct-horse-battery-staple")).toBeVisible();
  await expect(
    page
      .locator(".code")
      .filter({ hasText: /^\d{3} \d{3}$/ })
      .first(),
  ).toBeVisible();
  await audit(page, "item-detail");
  await page.getByRole("button", { name: "Copy Password" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Password copied. The clipboard clears in 30 s." })).toBeVisible();

  // ---- authenticator: every one-time code with copy, pinned codes first, "open first" per device
  await sidebar(page)
    .getByRole("link", { name: /^Authenticator/ })
    .click();
  const codes = page.getByTestId("authenticator-list");
  await expect(codes.getByTestId("totp-code").first()).toHaveText(/^\d{3} \d{3}$/);
  await expect(codes.getByText(/Example Forum/).first()).toBeVisible();
  await audit(page, "authenticator");
  await codes
    .getByRole("button", { name: /^Copy Code of Example Forum/ })
    .first()
    .click();
  await expect(page.getByRole("status").filter({ hasText: /Code of Example Forum copied/ })).toBeVisible();
  await codes
    .getByRole("button", { name: /^Pin Example Forum/ })
    .first()
    .click();
  await expect(codes.getByRole("button", { name: /^Unpin Example Forum/ }).first()).toBeVisible();
  await expect(codes.locator("li").first()).toContainText("Example Forum");
  await page.getByRole("switch", { name: "Open first" }).click();
  expect(await page.evaluate(() => localStorage.getItem("paopass:start"))).toBe("authenticator");
  await page.getByRole("switch", { name: "Open first" }).click();
  expect(await page.evaluate(() => localStorage.getItem("paopass:start"))).toBe("items");
  await sidebar(page)
    .getByRole("link", { name: /^All items/ })
    .click();
  await openItem(page, "forum", /Example Forum/);

  // ---- attach a file and download it back
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "recovery-codes.txt", mimeType: "text/plain", buffer: Buffer.from("code-1\ncode-2\n") });
  await expect(page.getByText("recovery-codes.txt", { exact: true })).toBeVisible({ timeout: 15_000 });
  const att = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const attFile = await att;
  expect(attFile.suggestedFilename()).toBe("recovery-codes.txt");
  expect((await readFile(await attFile.path())).toString()).toBe("code-1\ncode-2\n");

  // ---- create a login with a generated password
  await page.getByRole("button", { name: "New", exact: true }).click();
  await audit(page, "item-new");
  await page.getByLabel("Title", { exact: true }).fill("My Bank");
  await page.getByLabel("Username", { exact: true }).fill("pedro");
  await page.getByRole("button", { name: "Generate Password" }).click();
  await expect(page.getByRole("dialog", { name: "Password generator" })).toBeVisible();
  await audit(page, "generator-dialog");
  await page.getByRole("button", { name: "Use this password" }).click();
  await page.getByLabel("Website 1", { exact: true }).fill("https://bank.example");
  // the same website twice must not break the item view
  await page.getByRole("button", { name: "Add website" }).click();
  await page.getByLabel("Website 2", { exact: true }).fill("https://bank.example");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "My Bank" })).toBeVisible();

  // ---- Trash with Undo
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await sidebar(page)
    .getByRole("link", { name: /^Trash/ })
    .click();
  await audit(page, "trash-empty");
  await sidebar(page).getByRole("link", { name: "All items" }).click();
  await openItem(page, "bank", /My Bank/);

  // ---- selection mode: tick items, move them to the Trash at once, undo
  await sidebar(page).getByRole("link", { name: "All items" }).click();
  await page.getByLabel("Search", { exact: true }).fill("");
  const trashLink = sidebar(page).getByRole("link", { name: /^Trash/ });
  const trashCount = async () => Number(((await trashLink.textContent()) ?? "").replace(/\D/g, "") || 0);
  const trashedBefore = await trashCount();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bulk = page.getByTestId("bulk-bar");
  const rows = page.getByRole("list", { name: "Items" }).getByRole("checkbox");
  await rows.nth(0).check();
  await rows.nth(1).check();
  await expect(bulk.getByText("2 items selected")).toBeVisible();
  await bulk.getByRole("button", { name: "Move to Trash" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Move to Trash" }).click();
  await expect(page.getByText("2 items moved to Trash")).toBeVisible({ timeout: 30_000 });
  await expect.poll(trashCount).toBe(trashedBefore + 2);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(trashCount, { timeout: 30_000 }).toBe(trashedBefore);
  await openItem(page, "bank", /My Bank/);

  // ---- deep link survives a reload (and the lock that comes with it)
  const itemUrl = page.url();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Unlock" })).toBeVisible();
  await audit(page, "unlock");
  await page.getByLabel("Master password", { exact: true }).fill("wrong password!!");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText("Wrong master password.")).toBeVisible();
  await page.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "My Bank" })).toBeVisible({ timeout: 60_000 });
  expect(page.url()).toBe(itemUrl);

  // ---- lock button
  await sidebar(page).getByRole("button", { name: "Lock" }).click();
  await expect(page.getByText("Your vault is locked.")).toBeVisible();
  await page.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Unlock" }).click();
  await waitVault(page);

  // ---- PIN unlock: set it, survive a reload, count a wrong PIN, then turn it off again
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^Security/ }).click();
  const pinForm = page.getByTestId("pin-form");
  await pinForm.getByLabel("New PIN", { exact: true }).fill("480913");
  await pinForm.getByLabel("Repeat the PIN", { exact: true }).fill("480913");
  await pinForm.getByRole("button", { name: "Turn on PIN unlock" }).click();
  await stepUp(page);
  await expect(page.getByRole("button", { name: "Change PIN" })).toBeVisible({ timeout: 60_000 });
  await page.reload();
  const pinUnlock = page.getByTestId("pin-unlock");
  await expect(pinUnlock).toBeVisible();
  await pinUnlock.getByLabel("PIN", { exact: true }).fill("111222");
  await expect(page.getByText("Wrong PIN. 4 attempts left.")).toBeVisible({ timeout: 60_000 });
  await pinUnlock.getByLabel("PIN", { exact: true }).fill("480913");
  await waitVault(page);
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(page.getByRole("button", { name: "Turn on PIN unlock" })).toBeVisible();
  await sidebar(page).getByRole("link", { name: "All items" }).click();

  // ---- second device: sign in with password + Secret Key, edit; device 1 gets it in real time
  const ctx2 = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const p2 = await newPage(ctx2);
  await signIn(p2, secretKey.toLowerCase());
  await waitVault(p2);
  await openItem(p2, "bank", /My Bank/);
  await p2.getByRole("button", { name: "Edit", exact: true }).click();
  await p2.getByLabel("Title", { exact: true }).fill("My Bank (edited on phone)");
  await p2.getByRole("button", { name: "Save" }).first().click();
  await expect(p2.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(p2.getByRole("heading", { level: 2, name: "My Bank (edited on phone)" })).toBeVisible();
  await expect(page.getByRole("link", { name: /My Bank \(edited on phone\)/ })).toBeVisible({ timeout: 10_000 });

  // ---- e-mail aliases
  await sidebar(page).getByRole("link", { name: "E-mail aliases" }).click();
  await page.getByLabel("Prefix (optional)", { exact: true }).fill("shop");
  await page.getByRole("button", { name: "Create and copy" }).click();
  await expect(page.getByText(/^shop\.[a-z2-9]{5}@alias\.localhost$/)).toBeVisible();
  await page.getByRole("switch", { name: /^Active: shop\./ }).click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await audit(page, "aliases");

  // ---- Settings → Security: devices, sign out the phone
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await audit(page, "settings");
  await page.getByRole("link", { name: /^Security/ }).click();
  await expect(page.getByText("This device", { exact: true })).toBeVisible();
  await audit(page, "settings-security");
  await section(page, "Signed-in devices").getByRole("button", { name: "Sign out", exact: true }).click();
  await stepUp(page, "Sign out device");
  await expect(section(page, "Signed-in devices").getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);

  // ---- Install the extension, from the "Add a device" area (packages: e2e/ext-fixture.ts)
  await page.route("**/ext/index.json", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(EXT_INDEX) }),
  );
  await section(page, "Signed-in devices").getByRole("link", { name: "Install the browser extension" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Install the browser extension" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Install in Firefox" })).toHaveAttribute("href", "/ext/paopass-0.2.0.3.xpi");
  await audit(page, "extension-install");
  // One setup code for the extension's Secret Key field, behind the master password (the
  // Add a device flow): this server, the e-mail and the Secret Key, never the password.
  await page.getByRole("button", { name: "Get a setup code for the extension" }).click();
  await stepUp(page);
  const extCode = (await page.getByTestId("ext-setup-code").innerText()).trim();
  expect(extCode).toMatch(/^PPS1-/);
  expect(extCode).not.toContain(PASSWORD);
  await audit(page, "extension-setup-code");
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(page.getByTestId("ext-setup-code")).toHaveCount(0);
  await page.unroute("**/ext/index.json");
  await page.goBack();
  await expect(page.getByText("This device", { exact: true })).toBeVisible();

  // ---- encrypted export, with the attachment files (on by default when there are any)
  await page.getByRole("link", { name: /^Import & export/ }).click();
  const withFiles = page.getByLabel(/^Include attachment files \(1 file, 14 B\)/);
  await expect(withFiles).toBeChecked();
  await audit(page, "settings-data");
  await page.getByLabel("Password for the export file", { exact: true }).fill("export-password-1");
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download encrypted export" }).click();
  await stepUp(page); // every export asks for the master password, like creating an invite
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^paopass-export-\d{4}-\d{2}-\d{2}\.ppx$/);
  const ppx = await readFile(await file.path());
  expect(ppx.subarray(0, 4).toString()).toBe("PPX1");

  // ---- export for another password manager (Bitwarden JSON), behind the danger warning and the step-up
  await page.getByRole("button", { name: "Download Bitwarden-compatible JSON (unencrypted)" }).click();
  await expect(page.getByRole("dialog").getByText(/Not included: .*1 attachment file/)).toBeVisible();
  const bwDl = page.waitForEvent("download");
  await stepUp(page, "Download anyway");
  const bw = JSON.parse((await readFile(await (await bwDl).path())).toString()) as { encrypted: boolean; items: { name: string }[] };
  expect(bw.encrypted).toBe(false);
  expect(bw.items.map((i) => i.name)).toContain("Example Forum");

  // ---- unencrypted PaoPass JSON: the warning and the step-up in one dialog
  await page.getByRole("button", { name: "Download unencrypted JSON" }).click();
  await expect(page.getByRole("dialog").getByText(/all your passwords in plain text/)).toBeVisible();
  const jsonDl = page.waitForEvent("download");
  await stepUp(page, "Download anyway");
  const plainJson = JSON.parse((await readFile(await (await jsonDl).path())).toString()) as { format: string; files?: unknown[] };
  expect(plainJson.format).toBe("paopass-export");
  expect(plainJson.files).toHaveLength(1);

  // ---- invite flow
  await page.getByRole("link", { name: /^Family & invites/ }).click();
  await page.getByLabel("Their e-mail", { exact: true }).fill("kid@example.com");
  await page.getByRole("button", { name: "Create invite" }).click();
  await stepUp(page);
  const inviteLink = (await page.getByTestId("invite-link").innerText()).trim();
  expect(inviteLink).toContain("#invite=");
  // the link carries the inviter's safety number, so the new member's device can confirm them
  expect(inviteLink).toMatch(/&fp=\d{40}$/);
  // The admin is told that alerts and aliases need the address verified in Email Routing.
  await expect(page.getByTestId("invite-mail-hint")).toContainText("kid@example.com");
  await audit(page, "settings-family");
  await page.getByRole("link", { name: /^About/ }).click();
  await audit(page, "settings-about");

  // ---- the invited kid signs up from the code without that number (typed by hand), so the kid's
  // device has to verify the owner by comparing safety numbers before saving into her vault
  const kidCtx = await browser.newContext();
  const kid = await newPage(kidCtx);
  await kid.goto(inviteLink.replace(/^https?:\/\/[^/]+/, "").replace(/&fp=\d+$/, ""));
  await expect(kid.getByLabel("Invite code", { exact: true })).not.toHaveValue("");
  await signup(kid, { password: KID_PASSWORD });
  await kid.getByLabel("I saved my Secret Key somewhere safe").check();
  await kid.getByRole("button", { name: "Continue" }).click();
  await waitVault(kid);
  await sidebar(kid).getByRole("link", { name: "Settings" }).click();
  await kid.getByRole("link", { name: /^Account/ }).click();
  await audit(kid, "settings-account");
  const kidSafety = (await kid.getByTestId("my-safety-number").innerText()).trim();
  expect(kidSafety).toMatch(/^\d{5}( \d{5}){7}$/);

  // ---- owner moves the item into "Família" and shares the vault, checking the safety number
  await sidebar(page).getByRole("link", { name: "All items" }).click();
  await openItem(page, "bank", /My Bank/);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Vault", { exact: true }).selectOption({ label: "Família" });
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByText("Família", { exact: true }).first()).toBeVisible();
  await sidebar(page).getByRole("link", { name: "Share Família" }).click();
  await expect(page.getByTestId("safety-number")).toHaveText(kidSafety);
  await audit(page, "share-vault");
  await page.getByLabel("The numbers match").check();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(section(page, "People with access").getByText("kid@example.com", { exact: true })).toBeVisible({ timeout: 15_000 });

  // ---- the kid sees the shared vault and the item (real-time push)
  await expect(sidebar(kid).getByRole("link", { name: /^Família/ })).toBeVisible({ timeout: 15_000 });
  await sidebar(kid).getByRole("link", { name: "All items" }).click();
  await kid.getByLabel("Search", { exact: true }).fill("bank");
  await expect(kid.getByRole("link", { name: /My Bank/ })).toBeVisible();

  // ---- the owner isn't verified on the kid's device: the vault reads fine, but saving there is refused
  await sidebar(kid)
    .getByRole("link", { name: /^Família/ })
    .click();
  const banner = kid.getByTestId("unverified-banner").filter({ visible: true });
  await expect(banner).toContainText(`Shared by ${EMAIL} — not verified yet. Compare safety numbers with them to save here.`);
  await audit(kid, "vault-unverified");
  await kid.getByRole("button", { name: "New", exact: true }).click();
  await expect(kid.getByLabel("Vault", { exact: true }).locator("option", { hasText: "Família" })).toHaveCount(0);
  await kid.getByRole("button", { name: "Cancel", exact: true }).first().click();
  await kid.getByRole("dialog", { name: "Discard your changes?" }).getByRole("button", { name: "Discard" }).click(); // the blank form
  await kid.getByRole("link", { name: /My Bank/ }).click();
  await expect(kid.getByRole("heading", { level: 2, name: /My Bank/ })).toBeVisible();
  await expect(kid.getByText("Not verified", { exact: true })).toBeVisible();
  await expect(kid.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await kid.keyboard.press("e"); // the edit shortcut does nothing either
  await expect(kid.getByRole("button", { name: "Save" })).toHaveCount(0);

  // ---- the kid compares the owner's number (she reads hers in Settings → Account) and confirms
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^Account/ }).click();
  const ownerSafety = (await page.getByTestId("my-safety-number").innerText()).trim();
  expect(inviteLink).toContain(`&fp=${ownerSafety.replace(/ /g, "")}`);
  await kid.getByRole("button", { name: "Compare safety numbers" }).click();
  const verify = kid.getByRole("dialog", { name: `Verify ${EMAIL}` });
  await expect(verify.getByTestId("owner-safety-number")).toHaveText(ownerSafety);
  await audit(kid, "verify-owner");
  await expect(verify.getByRole("button", { name: "Confirm", exact: true })).toBeDisabled();
  // A mismatch is a way out of the dialog too, with what to do about it.
  await verify.getByRole("button", { name: "They don't match", exact: true }).click();
  await expect(verify.getByRole("alert")).toHaveText(
    `Don't save anything in this vault. Tell ${EMAIL} and whoever runs your server: the server may have been changed.`,
  );
  await audit(kid, "verify-owner-mismatch");
  await expect(verify.getByRole("button", { name: "Confirm", exact: true })).toBeDisabled();
  // The checkbox attests what the owner's side attests when sharing: the numbers are the same.
  await verify.getByLabel("The numbers match").check();
  await verify.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(kid.getByText("Verified. You can save in this vault now.")).toBeVisible();
  await expect(kid.getByTestId("unverified-banner")).toHaveCount(0);
  await kid.getByRole("button", { name: "Edit", exact: true }).click();
  await kid.getByLabel("Folder", { exact: true }).fill("Bills");
  await kid.getByRole("button", { name: "Save" }).first().click();
  await expect(kid.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(kid.getByText("Bills", { exact: true }).first()).toBeVisible();
  await kidCtx.close();
  await ctx2.close();

  // ---- the encrypted export restores into a brand-new account, attachment included
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^Family & invites/ }).click();
  await page.getByLabel("Their e-mail", { exact: true }).fill("fresh@example.com");
  await page.getByRole("button", { name: "Create invite" }).click();
  await stepUp(page);
  const freshLink = (await page.getByTestId("invite-link").innerText()).trim();
  const freshCtx = await browser.newContext();
  const fresh = await newPage(freshCtx);
  await fresh.goto(freshLink.replace(/^https?:\/\/[^/]+/, ""));
  await signup(fresh, { password: "fresh master password 789" });
  await fresh.getByLabel("I saved my Secret Key somewhere safe").check();
  await fresh.getByRole("button", { name: "Continue" }).click();
  await expect(fresh.getByRole("heading", { name: "Welcome! Bring your passwords" })).toBeVisible({ timeout: 60_000 });
  await fresh.locator('input[type="file"]').setInputFiles({ name: "export.ppx", mimeType: "application/octet-stream", buffer: ppx });
  await fresh.getByLabel("Export passphrase", { exact: true }).fill("export-password-1");
  await fresh.getByRole("button", { name: "Open file" }).click();
  await expect(fresh.getByText(/1 attachment file\(s\) \(14 B\) will be encrypted again/)).toBeVisible({ timeout: 60_000 });
  await fresh.getByRole("button", { name: /^Import \d+ items?$/ }).click();
  await expect(fresh.getByRole("heading", { name: "Import finished" })).toBeVisible({ timeout: 60_000 });
  await expect(fresh.getByText(/1 attachment file restored\./)).toBeVisible();
  await fresh.getByRole("button", { name: "See my items" }).click();
  await openItem(fresh, "forum", /Example Forum/);
  await expect(fresh.getByText("recovery-codes.txt", { exact: true })).toBeVisible();
  const restored = fresh.waitForEvent("download");
  await fresh.getByRole("button", { name: "Download", exact: true }).click();
  const restoredFile = await restored;
  expect(restoredFile.suggestedFilename()).toBe("recovery-codes.txt");
  expect((await readFile(await restoredFile.path())).toString()).toBe("code-1\ncode-2\n");
  await freshCtx.close();

  // ---- two-factor: enable, then a new device must provide a code
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^Security/ }).click();
  const tfa = section(page, "Two-factor sign-in");
  await tfa.getByLabel("Confirm with your master password", { exact: true }).fill(PASSWORD);
  await tfa.getByRole("button", { name: "Turn on" }).click();
  const secret = (await page.getByTestId("totp-secret").innerText()).trim();
  await audit(page, "two-factor-enrol");
  await page.getByLabel("6-digit code from the app", { exact: true }).fill((await totp(parseTotp(secret))).code);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  const recoveryCode = (await page.getByTestId("recovery-codes").innerText()).split("\n")[0]!.trim();
  await page.getByRole("button", { name: "I saved them" }).click();
  await expect(page.getByText("10 recovery codes left")).toBeVisible();

  const ctx3 = await browser.newContext();
  const p3 = await newPage(ctx3);
  await signIn(p3, secretKey);
  await expect(p3.getByRole("heading", { name: "Two-factor code" })).toBeVisible({ timeout: 60_000 });
  await audit(p3, "sign-in-two-factor");
  await p3.getByLabel("Two-factor code", { exact: true }).fill("000000");
  await p3.getByRole("button", { name: "Continue" }).click();
  await expect(p3.getByText("That code didn't work. Try the newest code from your app.")).toBeVisible();
  await p3.getByLabel("Two-factor code", { exact: true }).fill(recoveryCode);
  await p3.getByRole("button", { name: "Continue" }).click();
  await waitVault(p3);
  await ctx3.close();

  // ---- security key (WebAuthn) as second factor; a new device signs in with it instead of a code
  const owner = await virtualAuthenticator(page);
  await page.getByLabel("Name for the key", { exact: true }).fill("Test key");
  await page.getByRole("button", { name: "Add security key" }).click();
  await stepUp(page);
  await expect(section(page, "Security keys and passkeys").getByText("Test key", { exact: true })).toBeVisible({ timeout: 15_000 });
  const { credentials } = await owner.cdp.send("WebAuthn.getCredentials", { authenticatorId: owner.authenticatorId });
  // ---- add a device with the setup code (QR / PPS1-…): no typing of the Secret Key
  await section(page, "Signed-in devices").getByRole("button", { name: "Add a device" }).click();
  await stepUp(page);
  const setupCode = (await page.getByTestId("setup-code").innerText()).trim();
  expect(setupCode).toMatch(/^PPS1-/);
  await audit(page, "settings-security-full");
  const ctx5 = await browser.newContext();
  const p5 = await newPage(ctx5);
  const phone = await virtualAuthenticator(p5);
  for (const c of credentials) await phone.cdp.send("WebAuthn.addCredential", { authenticatorId: phone.authenticatorId, credential: c });
  await p5.goto("/");
  await p5.getByRole("button", { name: "Use a setup code from another device" }).click();
  await p5.getByLabel("Setup code", { exact: true }).fill(setupCode);
  await p5.getByRole("button", { name: "Use code" }).click();
  await expect(p5.getByLabel("Secret Key", { exact: true })).toHaveValue(secretKey);
  await p5.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await p5.getByRole("button", { name: "Sign in", exact: true }).click();
  await waitVault(p5); // the virtual security key answered the second factor; no code was asked
  await ctx5.close();

  // ---- Send: a one-view link opened by someone without an account
  await sidebar(page).getByRole("link", { name: "Secure send" }).click();
  await page.getByLabel("What do you want to share?", { exact: true }).fill("guest wifi: pao-de-queijo");
  await audit(page, "send-create");
  await page.getByRole("button", { name: "Create link" }).click();
  const sendLink = (await page.getByTestId("send-link").innerText()).trim();
  const guestCtx = await browser.newContext();
  const guest = await newPage(guestCtx);
  const guestCsp = watchCsp(guest);
  await guest.goto(sendLink.replace(/^https?:\/\/[^/]+/, ""));
  await audit(guest, "send-public");
  await guest.getByRole("button", { name: "Reveal" }).click();
  await expect(guest.getByText("guest wifi: pao-de-queijo").first()).toBeVisible();
  await expect(guest.getByText("This was the last view.")).toBeVisible();
  const again = await guestCtx.newPage();
  await again.goto(sendLink.replace(/^https?:\/\/[^/]+/, ""));
  await expect(again.getByText("This link expired or was already used")).toBeVisible();
  await guestCtx.close();
  expect(guestCsp, "CSP violations on the public Send page").toEqual([]);

  // ---- activity log shows events and verifies its hash chain
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^Activity/ }).click();
  await expect(page.getByText(/^Log integrity verified \(\d+ events\)\.$/)).toBeVisible();
  await expect(page.getByText("Security key added")).toBeVisible();
  await audit(page, "settings-activity");

  // ---- health page
  await sidebar(page).getByRole("link", { name: "Password health" }).click();
  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByText("None of your passwords appear in known breaches.")).toBeVisible({ timeout: 30_000 });
  await audit(page, "health");

  // ---- appearance: theme + dark mode persist across reloads; language switches without locking
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^Appearance/ }).click();
  await page.getByRole("radio", { name: "Ocean" }).click();
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "ocean");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
  await audit(page, "settings-appearance-dark");
  await page.getByRole("combobox", { name: "Language" }).selectOption("pt");
  await expect(page.getByRole("heading", { level: 1, name: "Aparência" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await audit(page, "settings-appearance-pt");
  await page.getByRole("combobox", { name: "Idioma" }).selectOption("en");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "ocean");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");

  // ---- change the master password; this device keeps working with the new one
  await page.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Unlock" }).click();
  await waitVault(page);
  await sidebar(page).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^Security/ }).click();
  // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
  const NEW_PASSWORD = "an even longer new master password";
  const pwSection = section(page, "Change master password");
  await pwSection.getByLabel("Current master password", { exact: true }).fill(PASSWORD);
  await pwSection.getByLabel("New master password", { exact: true }).fill(NEW_PASSWORD);
  await pwSection.getByLabel("Confirm the new master password", { exact: true }).fill(NEW_PASSWORD);
  await pwSection.getByRole("button", { name: "Change master password" }).click();
  await expect(page.getByText("Master password changed. Other devices were signed out.")).toBeVisible({ timeout: 60_000 });
  await sidebar(page).getByRole("button", { name: "Lock" }).click();
  await page.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText("Wrong master password.")).toBeVisible();
  await page.getByLabel("Master password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Unlock" }).click();
  await waitVault(page);

  // ---- Recovery Kit: reset a "forgotten" master password from a new browser
  const ctx4 = await browser.newContext();
  const p4 = await newPage(ctx4);
  await p4.goto("/");
  await p4.getByRole("button", { name: "Forgot your master password?" }).click();
  await audit(p4, "recover");
  await p4.getByLabel("E-mail", { exact: true }).fill(EMAIL);
  await p4.getByLabel("Recovery key", { exact: true }).fill(recoveryKey);
  await p4.getByLabel("New master password", { exact: true }).fill("a brand new master password");
  await p4.getByLabel("Confirm the new master password", { exact: true }).fill("a brand new master password");
  await p4.getByRole("button", { name: "Reset and sign in" }).click();
  await expect(p4.getByRole("heading", { name: "Save your Emergency Kit" })).toBeVisible({ timeout: 60_000 });
  await expect(p4.getByTestId("recovery-key")).toHaveText(/^PPR1-/);
  await p4.getByLabel("I saved my Secret Key somewhere safe").check();
  await p4.getByRole("button", { name: "Continue" }).click();
  await waitVault(p4);
  await p4.getByLabel("Search", { exact: true }).fill("forum");
  await expect(p4.getByRole("link", { name: /Example Forum/ })).toBeVisible();
  await ctx4.close();

  expect(csp, "CSP / Trusted Types violations in the vault").toEqual([]);
  expect(errors, "uncaught errors in the vault").toEqual([]);
});

test("phone layout: sign-in screen fits without horizontal scrolling", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
  const p = await newPage(ctx);
  await p.goto("/");
  await expect(p.getByRole("tab", { name: "Sign in" })).toBeVisible();
  await audit(p, "phone-welcome");
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await ctx.close();
});

test("Install the extension: packages, steps and hashes to check, signed out; a note for the operator without packages", async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const p = await newPage(ctx);
  const csp = watchCsp(p);
  const errors = watchErrors(p);
  let index: string | null = JSON.stringify(EXT_INDEX);
  await p.route("**/ext/index.json", (r) =>
    index
      ? r.fulfill({ status: 200, contentType: "application/json", body: index })
      : // No packages yet: the vault's single-page fallback answers with HTML.
        r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>PaoPass</title>" }),
  );
  await p.goto("/");
  await p.getByRole("tab", { name: "Sign in" }).click();
  await p.getByRole("link", { name: "Install the browser extension" }).click();
  await expect(p.getByRole("heading", { level: 1, name: "Install the browser extension" })).toBeVisible();
  await expect(p.getByRole("link", { name: "Install in Firefox" })).toHaveAttribute("href", "/ext/paopass-0.2.0.3.xpi");
  await expect(p.getByRole("link", { name: "Download for Chrome and Edge" })).toHaveAttribute("href", "/ext/paopass-0.2.0.3-chrome.zip");
  await expect(p.getByRole("listitem").filter({ hasText: "Load unpacked" })).toBeVisible();
  await expect(p.getByText(/replace the contents of the same folder/)).toBeVisible();
  for (const f of EXT_INDEX.files) await expect(p.getByText(f.sha256, { exact: true })).toBeVisible();
  await expect(p.getByText(`PAOPASS_SERVER=${EXT_INDEX.server} PAOPASS_EXT_VERSION=${EXT_INDEX.version} pnpm run repro`)).toBeVisible();
  await expect(p.getByText(EXT_INDEX.geckoId)).toBeVisible();
  await audit(p, "extension-install-signed-out");

  // Right after installing, the extension opens this page with ?installed=1: next steps.
  await p.goto("/extension?installed=1");
  await expect(p.getByRole("status").filter({ hasText: "The extension is installed." })).toBeVisible();
  await audit(p, "extension-installed");
  // Signed out, the setup code needs a sign-in first, and the page comes back after it.
  await p.getByRole("button", { name: "Sign in to get a setup code" }).click();
  await expect(p.getByRole("tab", { name: "Sign in" })).toBeVisible();
  await expect(p).toHaveURL(/\/extension\?installed=1$/);

  index = null;
  await p.goto("/extension");
  await expect(p.getByRole("heading", { name: "No extension on this server yet" })).toBeVisible();
  await expect(p.getByText("pnpm run provision-extension", { exact: true })).toBeVisible();
  await expect(p.getByRole("link", { name: "Install in Firefox" })).toHaveCount(0);
  await audit(p, "extension-none");
  await p.getByRole("link", { name: "Back to sign in" }).click();
  await expect(p.getByRole("tab", { name: "Sign in" })).toBeVisible();
  expect(csp).toEqual([]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test("the instance serves its extension packages from /ext/ (Firefox install prompt, downloads, no-cache manifests)", async ({
  request,
}) => {
  const get = (p: string) => request.get(p, { maxRedirects: 0 });
  for (const [name, type] of [
    ["index.json", "application/json"],
    ["firefox/updates.json", "application/json"],
    // Firefox shows its install prompt only for this type.
    ["paopass-0.2.0.3.xpi", "application/x-xpinstall"],
    ["paopass-0.2.0.3-chrome.zip", "application/zip"],
  ] as const) {
    const r = await get(`/ext/${name}`);
    expect(r.status(), name).toBe(200);
    expect(r.headers()["content-type"], name).toBe(type);
    expect(r.headers()["cache-control"], name).toBe("no-cache");
    expect(r.headers()["x-content-type-options"], name).toBe("nosniff");
    expect(await r.text(), name).toBe(EXT_FILES[name]);
  }
  // Only what provision-extension writes is published, and build-info.json (the vault's
  // reproducible build) doesn't list it.
  // An unknown path gets the vault's index.html like any other (single-page-application
  // assets), which the Install page and Firefox's update check both read as "no packages".
  const missing = await request.get("/ext/notes.html", { headers: { "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty" } });
  expect(missing.headers()["content-type"]).toContain("text/html");
  expect(await missing.text()).not.toContain("alert(");
  const info = (await (await get("/build-info.json")).json()) as { files: Record<string, string> };
  expect(Object.keys(info.files).filter((f) => f.startsWith("ext/"))).toEqual([]);
});
