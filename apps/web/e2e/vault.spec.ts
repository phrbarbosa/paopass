import { expect, test, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { protonExport } from "../../../packages/core/test/fixtures/protonpass-export.ts";
import { parseTotp, totp } from "../../../packages/core/src/items/totp.ts";
import { audit } from "./axe.ts";

const EMAIL = "e2e-owner@example.com";
// Throwaway account on a fresh local instance created by the test run.
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const PASSWORD = "e2e master password 123";

async function waitVault(page: Page) {
  await expect(page.getByRole("navigation", { name: "PaoPass" })).toBeVisible({ timeout: 60_000 });
}

test("create account, import Proton Pass, use items, lock/unlock, second device sync", async ({ page, browser }) => {
  await page.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await page.goto("/");
  await audit(page, "welcome-login");

  // ---- create the owner account with the bootstrap token
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("E-mail").fill(EMAIL);
  await page.getByText("First account on this server?").click();
  await page.getByRole("textbox", { name: "Bootstrap token" }).fill("e2e-bootstrap");
  await audit(page, "welcome-create-account");
  await page.getByLabel("Master password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm master password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  // ---- Emergency Kit
  await expect(page.getByRole("heading", { name: "Your Emergency Kit" })).toBeVisible({ timeout: 60_000 });
  const secretKey = (await page.locator(".secret-key").innerText()).trim();
  expect(secretKey).toMatch(/^PP1-[0-9A-Z]{5}(-[0-9A-Z]{4,5}){5}$/);
  await audit(page, "emergency-kit");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Emergency Kit" }).click();
  expect((await download).suggestedFilename()).toBe("PaoPass-Emergency-Kit.html");
  await page.getByLabel("I saved my Secret Key somewhere safe").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await waitVault(page);

  // ---- import a (synthetic) Proton Pass ZIP
  await page.getByRole("button", { name: "Import" }).click();
  const zip = zipSync({ "Proton Pass/data.json": strToU8(JSON.stringify(protonExport)) });
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "Proton Pass_export.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await expect(page.getByText("2 vaults")).toBeVisible();
  await audit(page, "import-preview");
  await page.getByRole("button", { name: "Import 8 items" }).click();
  await expect(page.getByRole("button", { name: /^Família/ })).toBeVisible({ timeout: 60_000 });

  // ---- search and open an item; reveal password; TOTP
  await page.getByPlaceholder(/Search/).fill("forum");
  await page.getByRole("button", { name: /Example Forum/ }).click();
  await expect(page.getByRole("heading", { name: /Example Forum/ })).toBeVisible();
  await page.getByRole("button", { name: "Show" }).first().click();
  await expect(page.getByText("correct-horse-battery-staple")).toBeVisible();
  await audit(page, "item-view");
  await expect(
    page
      .locator(".kv")
      .getByText(/^\d{3} \d{3}$/)
      .first(),
  ).toBeVisible();
  if (process.env.SHOTS) {
    await page.getByPlaceholder(/Search/).fill("");
    await page.getByRole("button", { name: /Example Forum/ }).click();
    await page.screenshot({ path: `${process.env.SHOTS}/desktop-item.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOTS}/mobile-item.png` });
    await page.getByRole("button", { name: /Back/ }).first().click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOTS}/mobile-list.png` });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByPlaceholder(/Search/).fill("forum");
    await page.getByRole("button", { name: /Example Forum/ }).click();
  }
  await page.getByRole("button", { name: "Copy" }).first().click();
  await expect(page.getByRole("status")).toContainText("Copied");

  // ---- attach a file to the item and download it back
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "recovery-codes.txt", mimeType: "text/plain", buffer: Buffer.from("code-1\ncode-2\n") });
  await expect(page.getByText("recovery-codes.txt")).toBeVisible({ timeout: 15_000 });
  const att = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const attFile = await att;
  expect(attFile.suggestedFilename()).toBe("recovery-codes.txt");
  expect((await (await import("node:fs/promises")).readFile(await attFile.path())).toString()).toBe("code-1\ncode-2\n");

  // ---- create a new login with a generated password
  await page.getByRole("button", { name: "+ New item" }).click();
  await page.getByLabel("Title").fill("My Bank");
  await page.getByLabel("Username").fill("pedro");
  await page.getByRole("button", { name: "Generate" }).click();
  await audit(page, "item-edit-generator");
  await page.getByRole("button", { name: "Use this password" }).click();
  await page.getByPlaceholder("https://").first().fill("https://bank.example");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "My Bank" })).toBeVisible();

  // ---- lock and unlock (offline-capable local unlock)
  await page.getByRole("button", { name: "🔒 Lock" }).click();
  await expect(page.getByRole("heading", { name: "Locked" })).toBeVisible();
  await audit(page, "unlock");
  await page.getByLabel("Master password").fill("wrong password!!");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText("Wrong master password")).toBeVisible();
  await page.getByLabel("Master password").fill(PASSWORD);
  await page.getByRole("button", { name: "Unlock" }).click();
  await waitVault(page);
  await page.getByPlaceholder(/Search/).fill("bank");
  await expect(page.getByRole("button", { name: /My Bank/ })).toBeVisible();

  // ---- second device: log in with password + Secret Key and edit
  const ctx2 = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const p2 = await ctx2.newPage();
  await p2.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await p2.goto("/");
  await p2.getByLabel("E-mail").fill(EMAIL);
  await p2.getByLabel("Master password").fill(PASSWORD);
  await p2.getByLabel("Secret Key").fill(secretKey.toLowerCase());
  await p2.getByRole("button", { name: "Log in" }).last().click();
  await waitVault(p2);
  await p2.getByPlaceholder(/Search/).fill("bank");
  await p2.getByRole("button", { name: /My Bank/ }).click();
  await p2.getByRole("button", { name: "Edit" }).click();
  await p2.getByLabel("Title").fill("My Bank (edited on phone)");
  await p2.getByRole("button", { name: "Save" }).click();
  await expect(p2.getByRole("heading", { name: "My Bank (edited on phone)" })).toBeVisible();

  // device 1 receives the change by realtime push (no reload, no focus event)
  await expect(page.getByRole("button", { name: /My Bank \(edited on phone\)/ })).toBeVisible({ timeout: 10_000 });

  // ---- e-mail aliases
  await page.getByRole("button", { name: "E-mail aliases" }).click();
  await page.getByPlaceholder("prefix, e.g. netflix").fill("shop");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("table").getByText(/^shop\.[a-z2-9]{5}@alias\.localhost$/)).toBeVisible();
  await page.getByRole("button", { name: "Disable" }).click();
  await expect(page.getByRole("button", { name: "Enable" })).toBeVisible();
  await audit(page, "aliases");

  // ---- settings lists both devices; revoke the phone
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("This device", { exact: true })).toBeVisible();
  await audit(page, "settings");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByRole("button", { name: "Revoke" })).toHaveCount(0);

  // ---- encrypted export downloads a PPX1 file
  await page.getByPlaceholder("Export password (min. 8)").fill("export-password-1");
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download encrypted export" }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^paopass-export-\d{4}-\d{2}-\d{2}\.ppx$/);
  const fs = await import("node:fs/promises");
  const head = (await fs.readFile(await file.path())).subarray(0, 4).toString();
  expect(head).toBe("PPX1");

  // ---- invite flow produces a link
  await page.getByPlaceholder("E-mail").fill("kid@example.com");
  await page.getByRole("button", { name: "Create invite" }).click();
  const inviteLink = await page.getByText(/#invite=/).innerText();
  expect(inviteLink).toContain("#invite=");

  // ---- the invited kid creates an account from the link
  const kidCtx = await browser.newContext();
  const kid = await kidCtx.newPage();
  await kid.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await kid.goto(inviteLink.replace(/^https?:\/\/[^/]+/, ""));
  await expect(kid.getByLabel("Invite code")).not.toHaveValue("");
  await kid.getByLabel("Master password", { exact: true }).fill("kid master password");
  await kid.getByLabel("Confirm master password").fill("kid master password");
  await kid.getByRole("button", { name: "Create account" }).click();
  await kid.getByLabel("I saved my Secret Key somewhere safe").check({ timeout: 60_000 });
  await kid.getByRole("button", { name: "Continue" }).click();
  await waitVault(kid);
  await kid.getByRole("button", { name: "Settings" }).click();
  const kidSafety = (
    await kid
      .locator("dd")
      .filter({ hasText: /^\d{5}( \d{5}){7}$/ })
      .first()
      .innerText()
  ).trim();

  // ---- owner moves an item into "Família" and shares it, checking the safety number
  await page.getByRole("button", { name: "All items" }).click();
  await page.getByPlaceholder(/Search/).fill("bank");
  await page.getByRole("button", { name: /My Bank/ }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Vaults").selectOption({ label: "Família" });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: /My Bank/ })).toBeVisible();
  await page.getByRole("button", { name: "Share Família" }).click();
  await expect(page.locator(".secret-key")).toHaveText(kidSafety);
  await audit(page, "share-vault");
  await page.getByLabel("The numbers match").check();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.locator("td", { hasText: "kid@example.com" })).toBeVisible();

  // ---- the kid sees the shared vault and the moved item (via realtime push)
  await kid.getByRole("button", { name: "All items" }).click();
  await expect(kid.getByRole("button", { name: /^Família/ })).toBeVisible({ timeout: 15_000 });
  await kid.getByPlaceholder(/Search/).fill("bank");
  await expect(kid.getByRole("button", { name: /My Bank/ })).toBeVisible();
  await kidCtx.close();
  await ctx2.close();

  // ---- enable two-factor in Settings, then a new device must provide a code
  await page.getByRole("button", { name: "Settings" }).click();
  const tfaSection = page.locator("section.card", { has: page.getByRole("heading", { name: /Two-factor/ }) });
  await tfaSection.getByPlaceholder("Master password").fill(PASSWORD);
  await tfaSection.getByRole("button", { name: "Enable", exact: true }).click();
  const secret = (
    await page
      .locator(".kv, section")
      .getByText(/^[A-Z2-7]{32}$/)
      .first()
      .innerText()
  ).trim();
  const { code } = await totp(parseTotp(secret));
  await page.getByPlaceholder("123456").fill(code);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("button", { name: "Download codes" })).toBeVisible();
  const recoveryCode = (await page.locator("pre.secret-key").innerText()).split("\n")[0].trim();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("10 recovery codes left")).toBeVisible();

  const ctx3 = await browser.newContext();
  const p3 = await ctx3.newPage();
  await p3.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await p3.goto("/");
  await p3.getByLabel("E-mail").fill(EMAIL);
  await p3.getByLabel("Master password").fill(PASSWORD);
  await p3.getByLabel("Secret Key").fill(secretKey);
  await p3.getByRole("button", { name: "Log in" }).last().click();
  await expect(p3.getByRole("heading", { name: "Two-factor code" })).toBeVisible({ timeout: 60_000 });
  await audit(p3, "login-two-factor");
  await p3.getByLabel("Two-factor code").fill("000000");
  await p3.getByRole("button", { name: "Continue" }).click();
  await expect(p3.getByText("Invalid code")).toBeVisible();
  await p3.getByLabel("Two-factor code").fill(recoveryCode);
  await p3.getByRole("button", { name: "Continue" }).click();
  await waitVault(p3);
  await ctx3.close();

  // ---- Send: one-view link opened by someone without an account
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByLabel("Text", { exact: true }).fill("guest wifi: pao-de-queijo");
  await audit(page, "send-create");
  await page.getByRole("button", { name: "Create link" }).click();
  const sendLink = (await page.locator(".val.mono").filter({ hasText: "/send#" }).innerText()).trim();
  const guestCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  await guest.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await guest.goto(sendLink.replace(/^https?:\/\/[^/]+/, ""));
  await audit(guest, "send-public-view");
  await guest.getByRole("button", { name: "Reveal" }).click();
  await expect(guest.getByText("guest wifi: pao-de-queijo").first()).toBeVisible();
  await expect(guest.getByText("This was the last view.")).toBeVisible();
  const again = await guestCtx.newPage();
  await again.goto(sendLink.replace(/^https?:\/\/[^/]+/, ""));
  await expect(again.getByText(/expired or was already used/)).toBeVisible();
  await guestCtx.close();
  await page.getByRole("button", { name: "Settings" }).click();

  // ---- Recovery Kit: create it, then reset a "forgotten" master password from a new browser
  await page
    .locator("section.card", { has: page.getByRole("heading", { name: /Recovery Kit/ }) })
    .getByPlaceholder("Master password")
    .fill(PASSWORD);
  await page.getByRole("button", { name: "Create recovery key" }).click();
  const rk = (
    await page
      .locator(".secret-key")
      .filter({ hasText: /^PPR1-/ })
      .innerText()
  ).trim();
  expect(rk).toMatch(/^PPR1(-[0-9A-Z]{5}){11}$/);
  await page.getByRole("button", { name: "Done" }).click();

  const ctx4 = await browser.newContext();
  const p4 = await ctx4.newPage();
  await p4.addInitScript(() => localStorage.setItem("paopass:lang", "en"));
  await p4.goto("/");
  await p4.getByRole("button", { name: "Forgot your master password?" }).click();
  await audit(p4, "recover-account");
  await p4.getByLabel("E-mail").fill(EMAIL);
  await p4.getByLabel("Recovery key").fill(rk);
  await p4.getByLabel("New master password").fill("a brand new master password");
  await p4.getByLabel("Confirm master password").fill("a brand new master password");
  await p4.getByRole("button", { name: "Recover", exact: true }).click();
  await expect(p4.getByRole("heading", { name: "Your Emergency Kit" })).toBeVisible({ timeout: 60_000 });
  await expect(p4.getByText("New recovery key")).toBeVisible();
  await p4.getByLabel("I saved my Secret Key somewhere safe").check();
  await p4.getByRole("button", { name: "Continue" }).click();
  await waitVault(p4);
  await p4.getByPlaceholder(/Search/).fill("forum");
  await expect(p4.getByRole("button", { name: /Example Forum/ })).toBeVisible();
  await ctx4.close();
});
