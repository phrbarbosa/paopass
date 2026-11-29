// Visual review helper: SHOTS=<dir> pnpm exec playwright test e2e/shots.spec.ts
// Skipped unless SHOTS is set. Creates a throwaway instance with the synthetic Proton fixture.
import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { protonExport } from "../../../packages/core/test/fixtures/protonpass-export.ts";

const dir = process.env.SHOTS;
test.skip(!dir, "set SHOTS=<dir> to capture screenshots");

test("screenshots", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  await ctx.route("https://api.pwnedpasswords.com/**", (r) => r.fulfill({ status: 200, body: "" }));
  await ctx.addInitScript(() => localStorage.getItem("paopass:lang") || localStorage.setItem("paopass:lang", "pt"));
  const p = await ctx.newPage();
  const shot = (name: string) => p.screenshot({ path: `${dir}/${name}.png` });
  await p.goto("/");
  await shot("01-entrar");
  await p.getByRole("tab", { name: "Criar conta" }).click();
  await p.getByLabel("E-mail", { exact: true }).fill("ana@example.com");
  await p.getByLabel("Esta é a primeira conta deste servidor").check();
  await p.getByLabel("Token de instalação", { exact: true }).fill("e2e-bootstrap");
  await shot("02-cadastro-1");
  await p.getByRole("button", { name: "Continuar" }).click();
  await p.getByLabel("Senha mestra", { exact: true }).fill("uma senha mestra bem longa 9");
  await p.getByLabel("Confirme a senha mestra", { exact: true }).fill("uma senha mestra bem longa 9");
  await shot("03-cadastro-2");
  await p.getByRole("button", { name: "Continuar" }).click();
  await shot("04-cadastro-3");
  await p.getByRole("button", { name: "Criar conta" }).click();
  await expect(p.getByRole("heading", { name: "Salve seu Kit de Emergência" })).toBeVisible({ timeout: 60_000 });
  await shot("05-kit");
  await p.getByLabel("Guardei minha Secret Key em lugar seguro").check();
  await p.getByRole("button", { name: "Continuar" }).click();
  await expect(p.getByRole("heading", { name: "Boas-vindas! Traga suas senhas" })).toBeVisible({ timeout: 60_000 });
  await shot("06-importar");
  const zip = zipSync({ "Proton Pass/data.json": strToU8(JSON.stringify(protonExport)) });
  await p.locator('input[type="file"]').setInputFiles({ name: "export.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await expect(p.getByText("2 cofres")).toBeVisible();
  await shot("07-importar-previa");
  await p.getByRole("button", { name: "Importar 8 itens" }).click();
  await p.getByRole("button", { name: "Ver meus itens" }).click({ timeout: 60_000 });
  await p
    .getByRole("link", { name: /Example Forum/ })
    .first()
    .click();
  await p.waitForTimeout(300);
  await shot("08-item");
  await p.getByRole("button", { name: "Editar", exact: true }).click();
  await shot("09-editar");
  await p.getByRole("button", { name: "Cancelar" }).first().click();
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Saúde das senhas" }).click();
  await p.getByRole("button", { name: "Verificar agora" }).click();
  await p.waitForTimeout(800);
  await shot("10-saude");
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Configurações" }).click();
  await p.getByRole("link", { name: /^Segurança/ }).click();
  await shot("11-seguranca");
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Configurações" }).click();
  await p.getByRole("link", { name: /^Aparência/ }).click();
  await p.getByRole("radio", { name: "Escuro" }).click();
  await shot("12-aparencia-escuro");
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Todos os itens" }).click();
  await p.getByRole("link", { name: /Visa/ }).first().click();
  await p.waitForTimeout(300);
  await shot("13-escuro-cartao");
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Configurações" }).click();
  await p.getByRole("link", { name: /^Aparência/ }).click();
  await p.getByRole("radio", { name: "Floresta" }).click();
  await p.getByRole("radio", { name: "Claro" }).click();
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Gerador de senhas" }).click();
  await shot("14-gerador-floresta");
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Aliases de e-mail" }).click();
  await shot("15-aliases");
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Envio seguro" }).click();
  await shot("16-envio");
  await p.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Todos os itens" }).click();
  await p.setViewportSize({ width: 390, height: 844 });
  await shot("17-celular-lista");
  await p
    .getByRole("link", { name: /Example Forum/ })
    .first()
    .click();
  await p.waitForTimeout(300);
  await shot("18-celular-item");
  await p.getByRole("button", { name: "Mais", exact: true }).click();
  await shot("19-celular-menu");
  await ctx.close();
});
