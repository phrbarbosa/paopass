<script lang="ts">
  import { quickStrength, type DecryptedItem } from "@paopass/core";
  import { confirmAction, type MenuItem } from "@paopass/ui";
  import Avatar from "@paopass/ui/components/Avatar.svelte";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import Dialog from "@paopass/ui/components/Dialog.svelte";
  import Field from "@paopass/ui/components/Field.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import Menu from "@paopass/ui/components/Menu.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import Spinner from "@paopass/ui/components/Spinner.svelte";
  import Totp from "../../components/Totp.svelte";
  import VerifyOwner from "../../components/VerifyOwner.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { copy, download } from "../../lib/clipboard.ts";
  import { run } from "../../lib/errors.ts";
  import { fmtDate, fmtRelative, t, vaultName } from "../../lib/i18n.svelte.ts";
  import { TYPE_ICON, fmtSize, hostOf, safeHref, typeLabel } from "../../lib/items.ts";
  import { href, navigate } from "../../lib/router.svelte.ts";

  let {
    item,
    readonly,
    unverified = false,
    base,
    vaults,
    ontrash,
    ondelete,
  }: {
    item: DecryptedItem;
    readonly: boolean;
    /** In a shared vault whose owner isn't verified on this device (read-only until they are). */
    unverified?: boolean;
    base: string;
    vaults: { id: string; name: string }[];
    ontrash: () => void;
    ondelete: () => void;
  } = $props();
  const s = $derived(app.session!);
  const p = $derived(item.payload);
  const itemVault = $derived(s.vaults().find((v) => v.id === item.vaultId));
  const vaultLabel = $derived(itemVault ? vaultName(itemVault) : "");
  let heading = $state<HTMLHeadingElement>();

  $effect(() => {
    void item.id;
    // Announce the newly opened item without stealing focus from the list's arrow navigation.
    if (document.activeElement?.closest("a.item") === null || document.activeElement === document.body)
      heading?.focus({ preventScroll: true });
  });

  // ---- password warnings (local checks only; breach checks live in Password health)
  const reusedCount = $derived.by(() => {
    void app.rev;
    if (p.type !== "login" || !p.password) return 0;
    const pw = p.password;
    return s.items().filter((i) => i.id !== item.id && !i.trashed && i.payload.type === "login" && i.payload.password === pw).length;
  });
  const weak = $derived(p.type === "login" && !!p.password && quickStrength(p.password) <= 1);

  type Row = { label: string; value?: string; secret?: boolean; mono?: boolean; href?: string; copyable?: boolean };
  const rows = $derived.by((): Row[] => {
    const r: Row[] = [];
    const add = (label: string, value: string | undefined, o: Partial<Row> = {}) => value && r.push({ label, value, copyable: true, ...o });
    switch (p.type) {
      case "login":
        add(t("Username"), p.username);
        add(t("E-mail"), p.email);
        add(t("Password"), p.password, { secret: true, mono: true });
        add(t("Alias"), p.alias, { mono: true });
        break;
      case "card":
        add(t("Cardholder"), p.cardholder);
        add(t("Card number"), p.number, { secret: true, mono: true });
        add(t("Expires"), p.expMonth && p.expYear ? `${p.expMonth.padStart(2, "0")}/${p.expYear}` : p.expMonth || p.expYear);
        add(t("Security code"), p.cvv, { secret: true, mono: true });
        add(t("PIN"), p.pin, { secret: true, mono: true });
        add(t("Brand"), p.brand, { copyable: false });
        break;
      case "identity":
        add(t("Full name"), p.fullName ?? ([p.firstName, p.middleName, p.lastName].filter(Boolean).join(" ") || undefined));
        add(t("E-mail"), p.email);
        add(t("Phone"), p.phone);
        add(t("Birthdate"), p.birthdate);
        add(t("Company"), p.company);
        add(t("Job title"), p.jobTitle);
        add(t("Address"), [p.address1, p.address2].filter(Boolean).join(", ") || undefined);
        add(t("City"), p.city);
        add(t("State"), p.state);
        add(t("Postal code"), p.postalCode);
        add(t("Country"), p.country);
        break;
      case "sshKey":
        add(t("Public key"), p.publicKey, { mono: true });
        add(t("Private key"), p.privateKey, { secret: true, mono: true });
        add(t("Fingerprint"), p.fingerprint, { mono: true });
        break;
      case "wifi":
        add(t("Network name"), p.ssid);
        add(t("Password"), p.password, { secret: true, mono: true });
        add(t("Security"), p.security?.toUpperCase(), { copyable: false });
        break;
      case "alias":
        add(t("Alias address"), p.address, { mono: true });
        break;
    }
    return r;
  });

  // ---- move between vaults
  let moving = $state(false);
  let moveTo = $state("");
  async function doMove() {
    const id = await run(
      () => s.moveItem(item.id, moveTo),
      t("Moved to {vault}", { vault: vaults.find((v) => v.id === moveTo)?.name ?? "" }),
    );
    moving = false;
    if (id) await navigate(href(base, { id }), { replace: true });
  }

  async function duplicate() {
    const id = await run(
      () =>
        s.createItem(item.vaultId, {
          ...p,
          title: t("{title} (copy)", { title: p.title }),
          attachments: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      t("Duplicated"),
    );
    if (id) await navigate(href(base, { id }));
  }

  const menu = $derived<MenuItem[]>(
    item.trashed
      ? [
          { label: t("Restore"), icon: "undo", onselect: () => void run(() => s.restoreItem(item.id), t("Restored")) },
          { label: t("Delete forever"), icon: "trash", danger: true, onselect: ondelete },
        ]
      : [
          {
            label: t("Move to another vault"),
            icon: "folder",
            disabled: vaults.length < 2,
            onselect: () => ((moveTo = vaults.find((v) => v.id !== item.vaultId)?.id ?? ""), (moving = true)),
          },
          { label: t("Duplicate"), icon: "copy", onselect: () => void duplicate() },
          { label: t("Move to Trash"), icon: "trash", danger: true, onselect: ontrash },
        ],
  );

  function toggleFavorite() {
    void run(() => s.updateItem(item.id, { ...p, favorite: !p.favorite, updatedAt: Date.now() }));
  }

  // ---- attachments
  let uploading = $state(false);
  async function attach(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    uploading = true;
    await run(
      async () => {
        await s.addAttachment(item.id, { name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
      },
      t("“{name}” attached", { name: f.name }),
    );
    uploading = false;
    input.value = "";
  }
  async function getFile(aid: string) {
    const f = await run(() => s.getAttachment(item.id, aid));
    // Always a download, never rendered inline in this origin (HTML/SVG could run script).
    if (f) download(f.bytes as Uint8Array<ArrayBuffer>, f.name);
  }
  async function removeFile(aid: string, name: string) {
    if (!(await confirmAction({ title: t("Delete “{name}”?", { name }), confirmLabel: t("Delete"), danger: true }))) return;
    await run(() => s.removeAttachment(item.id, aid), t("Deleted"));
  }

  function onKey(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, select") !== null;
    if (
      !typing &&
      !readonly &&
      !item.trashed &&
      e.key.toLowerCase() === "e" &&
      !e.ctrlKey &&
      !e.metaKey &&
      !document.querySelector("dialog[open]")
    ) {
      e.preventDefault();
      void navigate(href(base, { id: item.id, edit: "1" }));
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<article class="detail">
  <div class="topbar">
    <a class="back" href={base} onclick={(e) => (e.preventDefault(), navigate(base))}><Icon name="chevron-left" />{t("Back")}</a>
  </div>

  <header class="head">
    <Avatar text={p.title || "?"} icon={p.type === "login" ? undefined : TYPE_ICON[p.type]} size={52} />
    <div class="grow">
      <h2 bind:this={heading} tabindex="-1">{p.title || t("Untitled")}</h2>
      <p class="meta">
        <span>{typeLabel(p.type)}</span><span aria-hidden="true">·</span><span><Icon name="folder" size={14} />{vaultLabel}</span>
        {#if p.folder}<span aria-hidden="true">·</span><span>{p.folder}</span>{/if}
        {#if unverified}<Badge tone="warn">{t("Not verified")}</Badge>{:else if readonly}<Badge>{t("Read only")}</Badge>{/if}
        {#if item.trashed}<Badge tone="warn">{t("In Trash")}</Badge>{/if}
      </p>
    </div>
    <div class="actions">
      {#if !readonly && !item.trashed}
        <IconButton
          icon="star"
          label={p.favorite ? t("Remove from favorites") : t("Add to favorites")}
          pressed={!!p.favorite}
          onclick={toggleFavorite}
          class={p.favorite ? "fav-on" : ""}
        />
        <Button variant="primary" icon="edit" onclick={() => navigate(href(base, { id: item.id, edit: "1" }))}>{t("Edit")}</Button>
      {/if}
      {#if !readonly}<Menu items={menu} />{/if}
    </div>
  </header>

  {#if unverified}<VerifyOwner vaultId={item.vaultId} />{/if}

  {#if weak || reusedCount}
    <div class="alerts">
      {#if weak}<p class="alert">
          <Icon name="warning" size={16} />{t("This password is weak. Generate a new one and change it on the site.")}
        </p>{/if}
      {#if reusedCount}<p class="alert">
          <Icon name="warning" size={16} />{t("This password is also used in {n} other items. If one site leaks, the others are exposed.", {
            n: reusedCount,
          })}
        </p>{/if}
    </div>
  {/if}

  {#if rows.length || (p.type === "login" && (p.totp || p.urls?.some((u) => u.url)))}
    <Section>
      <dl class="fields">
        {#each rows as r (r.label)}
          <Field
            label={r.label}
            value={r.value!}
            secret={r.secret}
            mono={r.mono}
            oncopy={r.copyable ? (v) => copy(v, r.label, { secret: !!r.secret }) : undefined}
          />
        {/each}
        {#if p.type === "login" && p.totp}
          <Field label={t("One-time code")} value="">
            {#snippet display()}<Totp uri={p.totp ?? ""} />{/snippet}
          </Field>
        {/if}
        {#if p.type === "login"}
          {#each (p.urls ?? []).filter((u) => u.url) as u, i (i)}
            {@const link = safeHref(u.url)}
            <Field label={t("Website")} value={u.url} oncopy={(v) => copy(v, t("Website"), { secret: false })}>
              {#snippet display()}<span class="truncate">{hostOf(u.url) ?? u.url}</span>{/snippet}
              {#if link}<IconButton
                  size="sm"
                  icon="external"
                  label={t("Open {site}", { site: hostOf(u.url) ?? u.url })}
                  onclick={() => window.open(link, "_blank", "noopener,noreferrer")}
                />{/if}
            </Field>
          {/each}
        {/if}
      </dl>
    </Section>
  {/if}

  {#if p.fields?.length}
    <Section title={t("More fields")}>
      <dl class="fields">
        {#each p.fields as f, i (i)}
          {#if f.kind === "totp"}
            <Field label={f.name} value="">{#snippet display()}<Totp uri={f.value} label={f.name} />{/snippet}</Field>
          {:else}
            <Field
              label={f.name}
              value={f.value}
              secret={f.kind === "hidden"}
              mono={f.kind === "hidden"}
              oncopy={(v) => copy(v, f.name, { secret: f.kind === "hidden" })}
            />
          {/if}
        {/each}
      </dl>
    </Section>
  {/if}

  {#if p.type === "login" && p.passkeys?.length}
    <Section title={t("Passkeys")} icon="fingerprint">
      <ul class="list-plain rows">
        {#each p.passkeys as pk, i (i)}
          <li class="row-item small">
            <span class="mono grow truncate">{pk.rpId}</span><span class="muted">{pk.userName}</span>
            {#if !pk.privateKey}<Badge tone="warn">{t("passkey.reference")}</Badge>{/if}
          </li>
        {/each}
      </ul>
    </Section>
  {/if}

  {#if p.note}
    <Section title={t("Notes")}>
      <p class="note">{p.note}</p>
    </Section>
  {/if}

  {#if (p.attachments ?? []).length || (!readonly && !item.trashed)}
    <Section title={t("Attachments")} icon="paperclip" description={t("Encrypted on this device before upload.")}>
      {#snippet actions()}
        {#if !readonly && !item.trashed}
          <label class="upload" class:busy={uploading}>
            {#if uploading}<Spinner size={16} />{t("Uploading…")}{:else}<Icon name="plus" size={16} />{t("Attach file")}{/if}
            <input type="file" class="sr-only" disabled={uploading} onchange={attach} />
          </label>
        {/if}
      {/snippet}
      {#if (p.attachments ?? []).length}
        <ul class="list-plain rows">
          {#each p.attachments ?? [] as a, i (i)}
            <li class="row-item">
              <Icon name="file" />
              <span class="grow truncate">{a.name}</span>
              <span class="muted small">{fmtSize(a.size)}</span>
              <Button size="sm" icon="download" onclick={() => getFile(a.id)}>{t("Download")}</Button>
              {#if !readonly}<IconButton
                  size="sm"
                  icon="trash"
                  label={t("Delete {name}", { name: a.name })}
                  onclick={() => removeFile(a.id, a.name)}
                />{/if}
            </li>
          {/each}
        </ul>
      {/if}
    </Section>
  {/if}

  <p class="stamp">
    {t("Created {date}", { date: fmtDate(p.createdAt) })} · {t("Updated {when}", { when: fmtRelative(p.updatedAt) })}
    {#if p.type === "login" && p.passwordUpdatedAt}
      · {t("Password changed {when}", { when: fmtRelative(p.passwordUpdatedAt) })}{/if}
  </p>
</article>

<Dialog
  bind:open={moving}
  title={t("Move to another vault")}
  description={t("People with access to the destination vault will see this item.")}
>
  <Select
    label={t("Destination")}
    bind:value={moveTo}
    options={vaults.filter((v) => v.id !== item.vaultId).map((v) => ({ value: v.id, label: v.name }))}
  />
  {#snippet actions()}
    <Button variant="ghost" onclick={() => (moving = false)}>{t("Cancel")}</Button>
    <Button variant="primary" onclick={doMove} disabled={!moveTo}>{t("Move")}</Button>
  {/snippet}
</Dialog>

<style>
  .detail {
    max-width: 48rem;
    margin: 0 auto;
    padding: var(--sp-5);
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .topbar {
    display: none;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    color: var(--accent-text);
    text-decoration: none;
    font-weight: 560;
    min-height: var(--control-h);
  }
  .head {
    display: flex;
    gap: var(--sp-4);
    align-items: center;
    flex-wrap: wrap;
  }
  h2 {
    font-size: var(--fs-2xl);
    overflow-wrap: anywhere;
    outline: none;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    align-items: center;
    color: var(--muted);
    font-size: var(--fs-sm);
    margin-top: 2px;
  }
  .meta span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .actions {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  .actions :global(.fav-on) {
    color: var(--warn);
  }
  .actions :global(.fav-on svg) {
    fill: currentColor;
  }
  .alerts {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .alert {
    display: flex;
    gap: var(--sp-2);
    align-items: flex-start;
    padding: var(--sp-3);
    border-radius: var(--radius);
    background: var(--warn-soft);
    font-size: var(--fs-sm);
  }
  .fields {
    margin: 0;
  }
  .note {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .upload {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    min-height: 2rem;
    padding: 0 var(--sp-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    font-size: var(--fs-xs);
    font-weight: 560;
    cursor: pointer;
  }
  .upload:focus-within {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .upload.busy {
    opacity: 0.7;
    cursor: progress;
  }
  .stamp {
    color: var(--muted);
    font-size: var(--fs-xs);
    text-align: center;
  }
  @media (max-width: 899px) {
    .topbar {
      display: block;
    }
    .detail {
      padding: var(--sp-3) var(--sp-4) var(--sp-6);
    }
    h2 {
      font-size: var(--fs-xl);
    }
  }
</style>
