<script lang="ts">
  // Emergency Kit (+ Recovery Kit) shown once after sign-up or recovery. Printable: the browser's
  // "Save as PDF" produces the PDF locally; nothing is uploaded.
  import brand from "virtual:brand";
  import Button from "@paopass/ui/components/Button.svelte";
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import QrCode from "../../components/QrCode.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { copy, download } from "../../lib/clipboard.ts";
  import { fmtDate, t } from "../../lib/i18n.svelte.ts";
  import { navigate } from "../../lib/router.svelte.ts";

  let saved = $state(false);
  const sk = app.pendingSecretKey;
  const rk = app.pendingRecoveryKey;
  const email = app.session?.email ?? "";
  const origin = location.origin;
  const created = fmtDate(Date.now());

  function esc(s: string) {
    return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  }

  // The Secret Key and the recovery key can be printed/saved separately, so they can be kept apart.
  let printMode = $state<"kit" | "recovery">("kit");
  function print(mode: "kit" | "recovery") {
    printMode = mode;
    queueMicrotask(() => window.print());
  }

  function downloadHtml(kind: "kit" | "recovery") {
    const box = (label: string, value: string, big = false) =>
      `<div class="box"><div class="l">${esc(label)}</div><div class="${big ? "k" : ""}">${esc(value)}</div></div>`;
    const title = kind === "kit" ? t("{name} Emergency Kit", { name: brand.name }) : t("{name} Recovery Kit", { name: brand.name });
    const body =
      kind === "kit"
        ? `<p>${esc(t("kit.printExplain"))}</p>${box(t("Server"), origin)}${box(t("E-mail"), email)}${box(t("Secret Key"), sk, true)}<div class="box"><div class="l">${esc(t("Master password"))}</div><div class="line"></div></div>`
        : `<p>${esc(t("kit.recoveryNote"))}</p>${box(t("Server"), origin)}${box(t("E-mail"), email)}${box(t("Recovery key"), rk, true)}`;
    const html = `<!doctype html><html lang="${document.documentElement.lang}"><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem;color:#111}.box{border:2px solid #333;border-radius:10px;padding:.75rem 1rem;margin:.75rem 0}.l{font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:#555}.k{font:20px ui-monospace,monospace;letter-spacing:.04em}.line{border-bottom:1px solid #999;height:2rem}</style>
<h1>${esc(title)}</h1>${body}<p>${esc(t("Created {date}", { date: created }))}</p></html>`;
    const base = brand.shortName.replace(/[^\w-]+/g, "-");
    download(html, `${base}-${kind === "kit" ? "Emergency" : "Recovery"}-Kit.html`, "text/html");
  }

  function done() {
    app.pendingSecretKey = "";
    app.pendingRecoveryKey = "";
    app.phase = "vault";
    app.offerExtension = true;
    void navigate(app.session?.items().length ? "/items" : "/import?welcome=1", { replace: true });
  }
</script>

<div class="wrap">
  <main class="sheet" id="main">
    <header class="no-print">
      <span class="ico"><Icon name="shield-check" size={24} /></span>
      <h1>{t("Save your Emergency Kit")}</h1>
      <p class="muted">{t("kit.explain")}</p>
    </header>

    <section class="kit" aria-label={t("Emergency Kit")} data-print={printMode}>
      <div class="kit-head">
        <img src="/brand/logo.svg" alt="" width="28" height="28" />
        <strong class="t-kit">{t("{name} Emergency Kit", { name: brand.name })}</strong>
        <strong class="t-rec">{t("{name} Recovery Kit", { name: brand.name })}</strong>
      </div>
      <dl>
        <div>
          <dt>{t("Server")}</dt>
          <dd>{origin}</dd>
        </div>
        <div>
          <dt>{t("E-mail")}</dt>
          <dd>{email}</dd>
        </div>
        <div class="sk-row">
          <dt>{t("Secret Key")}</dt>
          <dd class="secret-code" data-testid="secret-key">{sk}</dd>
        </div>
        {#if rk}
          <div class="rk-row">
            <dt>{t("Recovery key")}</dt>
            <dd class="secret-code" data-testid="recovery-key">{rk}</dd>
            <dd class="small muted note">{t("kit.recoveryNote")}</dd>
          </div>
        {/if}
        <div class="pw sk-row">
          <dt>{t("Master password")}</dt>
          <dd class="line">{t("(write it by hand only if you keep this on paper)")}</dd>
        </div>
      </dl>
      <div class="qr">
        <QrCode value={origin} label={t("QR code with the server address")} size={96} />
        <p class="small muted">{t("Created {date}", { date: created })}</p>
      </div>
    </section>

    <div class="actions no-print">
      <Button variant="primary" icon="download" onclick={() => print("kit")}>{t("Print or save as PDF")}</Button>
      <Button icon="file" onclick={() => downloadHtml("kit")}>{t("Download Emergency Kit")}</Button>
      {#if rk}
        <Button icon="download" onclick={() => print("recovery")}>{t("Print Recovery Kit separately")}</Button>
        <Button icon="file" onclick={() => downloadHtml("recovery")}>{t("Download Recovery Kit")}</Button>
      {/if}
      <Button variant="ghost" icon="copy" onclick={() => copy(sk, t("Secret Key"))}>{t("Copy Secret Key")}</Button>
    </div>

    <div class="confirm no-print">
      <Checkbox label={t("I saved my Secret Key somewhere safe")} hint={t("kit.whereToKeep")} bind:checked={saved} />
      <Button variant="primary" size="lg" disabled={!saved} onclick={done} iconRight="chevron-right">{t("Continue")}</Button>
    </div>
  </main>
</div>

<style>
  .wrap {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: var(--sp-5) var(--sp-4);
  }
  .sheet {
    width: min(40rem, 100%);
    display: flex;
    flex-direction: column;
    gap: var(--sp-5);
  }
  header {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .ico {
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .kit {
    background: var(--surface);
    border: 2px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: var(--sp-5);
    display: grid;
    grid-template-columns: 1fr auto;
    gap: var(--sp-4);
  }
  .kit-head {
    grid-column: 1 / -1;
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  dl {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
  }
  dt {
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
    font-weight: 650;
  }
  dd {
    margin: var(--sp-1) 0 0;
    overflow-wrap: anywhere;
  }
  .note {
    margin-top: var(--sp-1);
  }
  .line {
    border-bottom: 1px solid var(--border-strong);
    min-height: 2rem;
    color: var(--muted);
    font-size: var(--fs-xs);
  }
  .qr {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .confirm {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-4);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  @media (max-width: 560px) {
    .kit {
      grid-template-columns: 1fr;
    }
  }
  .t-rec {
    display: none;
  }
  @media print {
    [data-print="kit"] .rk-row,
    [data-print="recovery"] .sk-row,
    [data-print="recovery"] .t-kit {
      display: none;
    }
    [data-print="recovery"] .t-rec {
      display: inline;
    }
    .no-print {
      display: none !important;
    }
    .wrap {
      display: block;
      padding: 0;
    }
    .kit {
      border-color: #000;
      background: #fff;
      color: #000;
    }
    dt,
    .note {
      margin-top: var(--sp-1);
    }
    .line {
      color: #333;
    }
  }
</style>
