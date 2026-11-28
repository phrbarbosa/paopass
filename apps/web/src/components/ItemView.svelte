<script lang="ts">
  import type { DecryptedItem } from "@paopass/core";
  import CopyField from "./CopyField.svelte";
  import TotpCode from "./TotpCode.svelte";
  import { fmtDate, t } from "../lib/i18n.ts";
  import { TYPE_ICON, TYPE_LABEL, safeHref } from "../lib/types.ts";
  import { app, toast } from "../lib/app.svelte.ts";

  let uploading = $state(false);
  async function attach(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    uploading = true;
    try {
      await app.session!.addAttachment(item.id, { name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      uploading = false;
      input.value = "";
    }
  }
  async function download(aid: string) {
    try {
      const f = await app.session!.getAttachment(item.id, aid);
      // Always download, never render inline in this origin (an HTML/SVG file could run script).
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.bytes as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }));
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }
  const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

  let {
    item,
    onedit,
    ontrash,
    onrestore,
    ondelete,
    readonly = false,
  }: {
    item: DecryptedItem;
    onedit: () => void;
    ontrash: () => void;
    onrestore: () => void;
    ondelete: () => void;
    readonly?: boolean;
  } = $props();
  const p = $derived(item.payload);

  type Row = { label: string; value?: string; secret?: boolean; mono?: boolean; href?: string };
  const rows = $derived.by((): Row[] => {
    const r: Row[] = [];
    const add = (label: string, value: string | undefined, o: Partial<Row> = {}) => value && r.push({ label: t(label), value, ...o });
    switch (p.type) {
      case "login":
        add("Username", p.username);
        add("E-mail", p.email);
        add("Password", p.password, { secret: true });
        for (const u of p.urls ?? []) add("Website", u.url, { href: safeHref(u.url) });
        add("Alias", p.alias);
        break;
      case "card":
        add("Cardholder", p.cardholder);
        add("Card number", p.number, { secret: true, mono: true });
        add("Expiry month", p.expMonth && p.expYear ? `${p.expMonth}/${p.expYear}` : p.expMonth);
        add("Security code", p.cvv, { secret: true });
        add("PIN", p.pin, { secret: true });
        add("Brand", p.brand);
        break;
      case "identity":
        add("Full name", p.fullName ?? ([p.firstName, p.middleName, p.lastName].filter(Boolean).join(" ") || undefined));
        add("E-mail", p.email);
        add("Phone", p.phone);
        add("Birthdate", p.birthdate);
        add("Company", p.company);
        add("Job title", p.jobTitle);
        add("Address", [p.address1, p.address2].filter(Boolean).join(", ") || undefined);
        add("City", p.city);
        add("State", p.state);
        add("Postal code", p.postalCode);
        add("Country", p.country);
        break;
      case "sshKey":
        add("Public key", p.publicKey, { mono: true });
        add("Private key", p.privateKey, { secret: true });
        add("Fingerprint", p.fingerprint, { mono: true });
        break;
      case "wifi":
        add("Network name (SSID)", p.ssid);
        add("Password", p.password, { secret: true });
        add("Security", p.security);
        break;
      case "alias":
        add("Alias address", p.address, { mono: true });
        break;
    }
    return r;
  });
</script>

<article class="stack">
  <header class="row">
    <span style="font-size:1.6rem">{TYPE_ICON[p.type]}</span>
    <div style="min-width:0">
      <h2 style="margin:0;overflow-wrap:anywhere">
        {p.title || "—"}
        {#if p.favorite}<span title={t("Favorite")}>★</span>{/if}
      </h2>
      <span class="muted small">{t(TYPE_LABEL[p.type])}{p.folder ? ` · ${p.folder}` : ""}</span>
    </div>
    <span class="spacer"></span>
    {#if !readonly}
      {#if item.trashed}
        <button onclick={onrestore}>{t("Restore")}</button>
        <button class="danger" onclick={ondelete}>{t("Delete forever")}</button>
      {:else}
        <button class="primary" onclick={onedit}>{t("Edit")}</button>
        <button class="danger" onclick={ontrash} aria-label={t("Move to trash")}>🗑</button>
      {/if}
    {/if}
  </header>

  <dl class="kv card">
    {#each rows as r (r.label + r.value)}
      <dt>{r.label}</dt>
      <dd><CopyField value={r.value!} secret={r.secret} mono={r.mono} href={r.href} /></dd>
    {/each}
    {#if p.type === "login" && p.totp}
      <dt>{t("One-time code (TOTP)")}</dt>
      <dd><TotpCode uri={p.totp} /></dd>
    {/if}
    {#each p.fields ?? [] as f, i (i)}
      <dt>{f.name}</dt>
      <dd>
        {#if f.kind === "totp"}<TotpCode uri={f.value} />{:else}<CopyField
            value={f.value}
            secret={f.kind === "hidden"}
            href={f.kind === "url" ? safeHref(f.value) : ""}
          />{/if}
      </dd>
    {/each}
    {#if rows.length === 0 && !(p.fields ?? []).length && !(p.type === "login" && p.totp)}
      <dt class="muted">—</dt>
      <dd></dd>
    {/if}
  </dl>

  {#if p.type === "login" && p.passkeys?.length}
    <section class="card stack">
      <h3>{t("Passkeys")}</h3>
      {#each p.passkeys as pk (pk.credentialId)}
        <div class="row wrap small">
          <span class="mono">{pk.rpId}</span><span class="muted">{pk.userName}</span>
          {#if !pk.privateKey}<span class="badge warn">{t("passkey.reference")}</span>{/if}
        </div>
      {/each}
    </section>
  {/if}

  {#if (p.attachments ?? []).length || (!readonly && !item.trashed)}
    <section class="card stack">
      <div class="row">
        <h3 style="margin:0">{t("Attachments")}</h3>
        <span class="spacer"></span>
        {#if !readonly && !item.trashed}
          <label class="btn small" class:disabled={uploading}>
            {uploading ? t("Working…") : `+ ${t("Attach file")}`}<input type="file" hidden disabled={uploading} onchange={attach} />
          </label>
        {/if}
      </div>
      {#each p.attachments ?? [] as a (a.id)}
        <div class="row small">
          <span>📎</span><span class="spacer" style="overflow-wrap:anywhere">{a.name}</span><span class="muted">{fmtSize(a.size)}</span>
          <button class="small" onclick={() => download(a.id)}>{t("Download")}</button>
          {#if !readonly}<button
              class="small danger"
              onclick={() =>
                confirm(`${t("Delete")} ${a.name}?`) &&
                app.session!.removeAttachment(item.id, a.id).catch((e) => toast(String(e.message ?? e)))}
            >
              ✕
            </button>{/if}
        </div>
      {/each}
    </section>
  {/if}

  {#if p.note}
    <section class="card">
      <h3>{t("Notes")}</h3>
      <p style="white-space:pre-wrap;overflow-wrap:anywhere;margin:0">{p.note}</p>
    </section>
  {/if}

  <p class="muted small">
    {t("Created")}: {fmtDate(p.createdAt)} · {t("Updated")}: {fmtDate(p.updatedAt)}{p.importedFrom ? ` · ${p.importedFrom}` : ""}
  </p>
</article>
