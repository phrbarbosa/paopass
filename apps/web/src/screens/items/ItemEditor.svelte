<script lang="ts">
  import {
    parseTotp,
    quickStrength,
    registrableDomain,
    type CustomField,
    type FieldKind,
    type ItemPayload,
    type ItemType,
    type UrlMatch,
  } from "@paopass/core";
  import { confirmAction } from "@paopass/ui";
  import Button from "@paopass/ui/components/Button.svelte";
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import Dialog from "@paopass/ui/components/Dialog.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import Strength from "@paopass/ui/components/Strength.svelte";
  import TextField from "@paopass/ui/components/TextField.svelte";
  import { onDestroy, untrack } from "svelte";
  import GeneratorPanel from "../../components/GeneratorPanel.svelte";
  import { friendlyError } from "../../lib/errors.ts";
  import { t } from "../../lib/i18n.svelte.ts";
  import { CREATABLE, blank, typeLabel } from "../../lib/items.ts";
  import { setLeaveGuard } from "../../lib/router.svelte.ts";

  let {
    initial,
    isNew,
    vaultId,
    vaults,
    onsave,
    oncancel,
  }: {
    initial: ItemPayload;
    isNew: boolean;
    vaultId: string;
    vaults: { id: string; name: string }[];
    onsave: (p: ItemPayload, vaultId: string) => Promise<void>;
    oncancel: () => void;
  } = $props();

  // The draft is edited generically across item types (fields differ per type).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Draft = any;
  const start = untrack(() => JSON.stringify(initial));
  let p = $state<Draft>(untrack(() => structuredClone($state.snapshot(initial))));
  let targetVault = $state(untrack(() => vaultId));
  let busy = $state(false);
  let error = $state("");
  let genFor = $state<null | "password" | "wifi">(null);
  let genOpen = $state(false);
  let revealPw = $state(untrack(() => isNew));
  let titleEl = $state<HTMLInputElement | HTMLTextAreaElement>();

  const dirty = $derived(JSON.stringify(p) !== start || targetVault !== vaultId);
  setLeaveGuard(
    async () =>
      !dirty ||
      confirmAction({
        title: t("Discard your changes?"),
        message: t("You have unsaved changes in this item."),
        confirmLabel: t("Discard"),
        cancelLabel: t("Keep editing"),
        danger: true,
      }),
  );
  onDestroy(() => setLeaveGuard(null));
  $effect(() => {
    queueMicrotask(() => titleEl?.focus());
  });

  const totpError = $derived.by(() => {
    if (p.type !== "login" || !p.totp?.trim()) return "";
    try {
      parseTotp(p.totp.trim());
      return "";
    } catch {
      return t("Paste the setup key (letters and numbers) or the otpauth:// link from the site.");
    }
  });

  async function changeType(type: ItemType) {
    const b = blank(type) as Draft;
    const keep = new Set([
      "type",
      "title",
      "note",
      "fields",
      "favorite",
      "folder",
      "createdAt",
      "updatedAt",
      "attachments",
      "tags",
      "urls",
    ]);
    const lost = Object.entries(p).some(([k, v]) => !keep.has(k) && v !== "" && v != null && !(Array.isArray(v) && !v.length));
    if (
      lost &&
      !(await confirmAction({
        title: t("Change the item type?"),
        message: t("Fields that don't exist in the new type will be cleared."),
        confirmLabel: t("Change type"),
      }))
    )
      return;
    p = { ...b, title: p.title, note: p.note, fields: p.fields, favorite: p.favorite, folder: p.folder };
  }

  function addField() {
    p.fields = [...(p.fields ?? []), { name: "", kind: "text", value: "" } satisfies CustomField];
  }

  // Cards: show the number in groups of 4 while typing, store digits only.
  const cardDigits = (v: string) => v.replace(/\D/g, "").slice(0, 19);
  const cardPretty = (v: string) => cardDigits(v).replace(/(\d{4})(?=\d)/g, "$1 ");
  const cardBrand = $derived.by(() => {
    if (p.type !== "card") return "";
    const n = cardDigits(p.number ?? "");
    if (/^4/.test(n)) return "Visa";
    if (/^(5[1-5]|2[2-7])/.test(n)) return "Mastercard";
    if (/^3[47]/.test(n)) return "American Express";
    if (/^(4011|4312|4389|4514|4576|5041|5066|5067|509|6277|6362|6363|650|6516|6550)/.test(n)) return "Elo";
    if (/^(606282|3841)/.test(n)) return "Hipercard";
    return "";
  });
  const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 16 }, (_, i) => String(thisYear - 1 + i));

  async function save(ev: SubmitEvent) {
    ev.preventDefault();
    if (totpError) return;
    busy = true;
    error = "";
    try {
      const out: Draft = $state.snapshot(p);
      if (out.urls) out.urls = out.urls.filter((u: { url: string }) => u.url.trim());
      if (out.fields) out.fields = out.fields.filter((f: CustomField) => f.name.trim() || f.value.trim());
      if (out.type === "card" && out.number) out.number = cardDigits(out.number);
      if (out.type === "card" && !out.brand && cardBrand) out.brand = cardBrand;
      if (out.type === "login" && out.totp) out.totp = out.totp.trim();
      for (const k of Object.keys(out)) if (out[k] === "" || (Array.isArray(out[k]) && out[k].length === 0)) delete out[k];
      if (out.type === "login" && initial.type === "login" && out.password !== initial.password) out.passwordUpdatedAt = Date.now();
      out.title = out.title?.trim() || t("Untitled");
      out.updatedAt = Date.now();
      setLeaveGuard(null);
      await onsave(out as ItemPayload, targetVault);
    } catch (e) {
      error = friendlyError(e);
    } finally {
      busy = false;
    }
  }

  async function cancel() {
    if (
      dirty &&
      !(await confirmAction({
        title: t("Discard your changes?"),
        confirmLabel: t("Discard"),
        cancelLabel: t("Keep editing"),
        danger: true,
      }))
    )
      return;
    setLeaveGuard(null);
    oncancel();
  }

  function openGen(target: "password" | "wifi") {
    genFor = target;
    genOpen = true;
  }
  function useGenerated(pw: string) {
    p.password = pw;
    revealPw = true;
    genOpen = false;
  }

  const kinds = $derived<{ value: FieldKind; label: string }[]>([
    { value: "text", label: t("Text") },
    { value: "hidden", label: t("Hidden") },
    { value: "totp", label: t("One-time code") },
    { value: "url", label: t("Link") },
    { value: "email", label: t("E-mail") },
    { value: "phone", label: t("Phone") },
    { value: "date", label: t("Date") },
  ]);

  // Which pages a saved website is offered on (core/items/match.ts). "domain" is the default.
  const matchOptions = [
    { value: "domain", label: t("Whole domain and subdomains") },
    { value: "host", label: t("This address only") },
    { value: "startsWith", label: t("Pages starting with this URL") },
    { value: "exact", label: t("This exact page") },
    { value: "never", label: t("Never suggest") },
  ];

  function matchHint(url: string, match: string | undefined): string {
    if (!url.trim()) return "";
    const rule = match ?? "domain";
    if (rule !== "domain") return "";
    let host: string;
    try {
      host = new URL(url.includes("://") ? url : `https://${url}`).hostname;
    } catch {
      return "";
    }
    const d = registrableDomain(url);
    return d && d !== host
      ? t("Also offered on {domain} and every *.{domain} address.", { domain: d })
      : d
        ? t("Also offered on every *.{domain} address.", { domain: d })
        : "";
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && !document.querySelector("dialog[open]") && (e.preventDefault(), void cancel())} />

<form class="editor" onsubmit={save}>
  <header class="head">
    <h2>{isNew ? t("New {type}", { type: typeLabel(p.type).toLowerCase() }) : t("Edit {title}", { title: initial.title })}</h2>
    <div class="row">
      <Button variant="ghost" onclick={cancel}>{t("Cancel")}</Button>
      <Button variant="primary" type="submit" icon="check" loading={busy} disabled={!!totpError}>{t("Save")}</Button>
    </div>
  </header>

  {#if error}<p class="error-text" role="alert">{error}</p>{/if}

  <Section>
    {#if isNew}
      <div class="types" role="radiogroup" aria-label={t("Item type")}>
        {#each CREATABLE as ty (ty)}
          <button type="button" role="radio" aria-checked={p.type === ty} onclick={() => changeType(ty)}>{typeLabel(ty)}</button>
        {/each}
      </div>
    {/if}
    <TextField
      label={t("Title")}
      bind:value={p.title}
      bind:input={titleEl}
      required
      maxlength={200}
      placeholder={p.type === "login" ? t("e.g. Bank, Netflix") : ""}
    />
    <div class="grid2">
      <Select
        label={t("Vault")}
        bind:value={targetVault}
        options={vaults.map((v) => ({ value: v.id, label: v.name }))}
        hint={!isNew && targetVault !== vaultId ? t("The item will move when you save.") : undefined}
      />
      <TextField label={t("Folder")} bind:value={p.folder} maxlength={100} hint={t("Optional, to group items.")} />
    </div>
    <Checkbox label={t("Favorite")} bind:checked={p.favorite} />
  </Section>

  {#if p.type === "login"}
    <Section title={t("Sign-in details")} icon="key">
      <div class="grid2">
        <TextField label={t("Username")} bind:value={p.username} autocomplete="off" spellcheck={false} autocapitalize="off" />
        <TextField label={t("E-mail")} type="email" bind:value={p.email} autocomplete="off" />
      </div>
      <SecretField
        label={t("Password")}
        bind:value={p.password}
        bind:revealed={revealPw}
        autocomplete="new-password"
        ongenerate={() => openGen("password")}
      />
      {#if p.password}<Strength score={quickStrength(p.password)} />{/if}
      <fieldset class="urls">
        <legend>{t("Websites")}</legend>
        {#each p.urls ?? [] as u, i (i)}
          <div class="url-row">
            <TextField
              label={t("Website {n}", { n: i + 1 })}
              hideLabel
              bind:value={u.url}
              type="url"
              inputmode="url"
              placeholder="https://"
              autocomplete="off"
              spellcheck={false}
            />
            <Select
              label={t("Website {n} applies to", { n: i + 1 })}
              hideLabel
              value={u.match ?? "domain"}
              options={matchOptions}
              onchange={(v) => (u.match = v === "domain" ? undefined : (v as UrlMatch))}
            />
            <IconButton icon="x" label={t("Remove website {n}", { n: i + 1 })} onclick={() => p.urls.splice(i, 1)} />
          </div>
          {@const scope = matchHint(u.url, u.match)}
          {#if scope}<p class="hint url-hint">{scope}</p>{/if}
        {/each}
        <div>
          <Button size="sm" variant="ghost" icon="plus" onclick={() => (p.urls = [...(p.urls ?? []), { url: "" }])}>
            {t("Add website")}
          </Button>
        </div>
      </fieldset>
      <TextField
        label={t("One-time code (2FA) setup key")}
        bind:value={p.totp}
        mono
        autocomplete="off"
        spellcheck={false}
        error={totpError || undefined}
        hint={t("From the site's two-factor settings: the key under the QR code, or the otpauth:// link.")}
      />
    </Section>
  {:else if p.type === "card"}
    <Section title={t("Card")} icon="card">
      <TextField label={t("Cardholder name")} bind:value={p.cardholder} autocomplete="off" />
      <TextField
        label={t("Card number")}
        value={cardPretty(p.number ?? "")}
        oninput={(e: Event) => (p.number = cardDigits((e.currentTarget as HTMLInputElement).value))}
        inputmode="numeric"
        mono
        autocomplete="off"
        hint={cardBrand || undefined}
      />
      <div class="grid3">
        <Select
          label={t("Expiry month")}
          bind:value={p.expMonth}
          options={[{ value: "", label: "—" }, ...months.map((m) => ({ value: m, label: m }))]}
        />
        <Select
          label={t("Expiry year")}
          bind:value={p.expYear}
          options={[{ value: "", label: "—" }, ...years.map((y) => ({ value: y, label: y }))]}
        />
        <SecretField label={t("Security code")} bind:value={p.cvv} inputmode="numeric" maxlength={4} autocomplete="off" />
      </div>
      <SecretField label={t("PIN")} bind:value={p.pin} inputmode="numeric" maxlength={12} autocomplete="off" />
    </Section>
  {:else if p.type === "identity"}
    <Section title={t("Personal")} icon="user">
      <TextField label={t("Full name")} bind:value={p.fullName} autocomplete="off" />
      <div class="grid3">
        <TextField label={t("First name")} bind:value={p.firstName} autocomplete="off" />
        <TextField label={t("Middle name")} bind:value={p.middleName} autocomplete="off" />
        <TextField label={t("Last name")} bind:value={p.lastName} autocomplete="off" />
      </div>
      <div class="grid2">
        <TextField label={t("Birthdate")} type="date" bind:value={p.birthdate} />
        <TextField label={t("Gender")} bind:value={p.gender} autocomplete="off" />
      </div>
    </Section>
    <Section title={t("Contact")} icon="mail">
      <div class="grid2">
        <TextField label={t("E-mail")} type="email" bind:value={p.email} autocomplete="off" />
        <TextField label={t("Phone")} type="tel" bind:value={p.phone} autocomplete="off" />
      </div>
    </Section>
    <Section title={t("Address")} icon="home">
      <TextField label={t("Address line 1")} bind:value={p.address1} autocomplete="off" />
      <TextField label={t("Address line 2")} bind:value={p.address2} autocomplete="off" />
      <div class="grid2">
        <TextField label={t("City")} bind:value={p.city} autocomplete="off" />
        <TextField label={t("State")} bind:value={p.state} autocomplete="off" />
        <TextField label={t("Postal code")} bind:value={p.postalCode} autocomplete="off" />
        <TextField label={t("Country")} bind:value={p.country} autocomplete="off" />
      </div>
    </Section>
    <Section title={t("Work")} icon="identity">
      <div class="grid2">
        <TextField label={t("Company")} bind:value={p.company} autocomplete="off" />
        <TextField label={t("Job title")} bind:value={p.jobTitle} autocomplete="off" />
      </div>
    </Section>
  {:else if p.type === "wifi"}
    <Section title={t("Wi-Fi")} icon="wifi">
      <TextField label={t("Network name")} bind:value={p.ssid} autocomplete="off" />
      <SecretField
        label={t("Password")}
        bind:value={p.password}
        bind:revealed={revealPw}
        autocomplete="off"
        ongenerate={() => openGen("wifi")}
      />
      <Select
        label={t("Security")}
        bind:value={p.security}
        options={[
          { value: "", label: "—" },
          { value: "wpa3", label: "WPA3" },
          { value: "wpa2", label: "WPA2" },
          { value: "wpa", label: "WPA" },
          { value: "wep", label: "WEP" },
          { value: "none", label: t("Open (no password)") },
        ]}
      />
    </Section>
  {:else if p.type === "sshKey"}
    <Section title={t("SSH key")} icon="terminal">
      <TextField label={t("Private key")} multiline rows={6} bind:value={p.privateKey} mono spellcheck={false} />
      <TextField label={t("Public key")} multiline rows={3} bind:value={p.publicKey} mono spellcheck={false} />
      <TextField label={t("Fingerprint")} bind:value={p.fingerprint} mono spellcheck={false} />
    </Section>
  {:else if p.type === "alias"}
    <Section title={t("E-mail alias")} icon="at">
      <TextField label={t("Alias address")} bind:value={p.address} mono readonly />
    </Section>
  {/if}

  <Section title={t("Notes")} icon="note">
    <TextField label={t("Notes")} hideLabel multiline rows={p.type === "note" ? 10 : 4} bind:value={p.note} />
  </Section>

  <Section title={t("More fields")} description={t("Security questions, account numbers, recovery codes…")}>
    {#each p.fields ?? [] as f, i (i)}
      <div class="custom">
        <TextField label={t("Field name")} bind:value={f.name} />
        <Select label={t("Kind")} bind:value={f.kind} options={kinds} />
        {#if f.kind === "hidden"}
          <SecretField label={t("Value")} bind:value={f.value} autocomplete="off" />
        {:else}
          <TextField
            label={t("Value")}
            bind:value={f.value}
            mono={f.kind === "totp"}
            type={f.kind === "date" ? "date" : f.kind === "email" ? "email" : f.kind === "url" ? "url" : "text"}
          />
        {/if}
        <IconButton
          icon="trash"
          label={t("Remove field {name}", { name: f.name || String(i + 1) })}
          onclick={() => p.fields.splice(i, 1)}
        />
      </div>
    {/each}
    <div><Button size="sm" variant="ghost" icon="plus" onclick={addField}>{t("Add field")}</Button></div>
  </Section>

  <div class="foot row">
    <span class="muted small grow">
      {#if dirty}<Icon name="info" size={14} /> {t("Unsaved changes")}{/if}
    </span>
    <Button variant="ghost" onclick={cancel}>{t("Cancel")}</Button>
    <Button variant="primary" type="submit" icon="check" loading={busy} disabled={!!totpError}>{t("Save")}</Button>
  </div>
</form>

<Dialog bind:open={genOpen} title={t("Password generator")} onclose={() => (genFor = null)}>
  {#if genFor}<GeneratorPanel onuse={useGenerated} />{/if}
</Dialog>

<style>
  .editor {
    max-width: 48rem;
    margin: 0 auto;
    padding: var(--sp-5);
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-3);
    flex-wrap: wrap;
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--bg);
    padding: var(--sp-2) 0;
  }
  h2 {
    font-size: var(--fs-xl);
    overflow-wrap: anywhere;
  }
  .types {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .types button {
    border: 1px solid var(--border-strong);
    background: var(--surface);
    border-radius: 999px;
    padding: var(--sp-1) var(--sp-3);
    font-size: var(--fs-sm);
    cursor: pointer;
    min-height: 2rem;
  }
  .types button[aria-checked="true"] {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
    font-weight: 600;
  }
  .grid2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: var(--sp-3);
  }
  .grid3 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: var(--sp-3);
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  legend {
    font-size: var(--fs-sm);
    font-weight: 560;
    margin-bottom: var(--sp-1);
  }
  .url-row {
    display: flex;
    gap: var(--sp-1);
    align-items: flex-start;
  }
  .url-row > :global(:first-child) {
    flex: 1;
  }
  .url-row > :global(.field:nth-child(2)) {
    flex: 0 0 auto;
    max-width: 14rem;
  }
  .url-hint {
    margin: calc(-1 * var(--sp-1)) 0 var(--sp-1);
  }
  .custom {
    display: grid;
    grid-template-columns: 1fr 9rem 1.5fr auto;
    gap: var(--sp-2);
    align-items: end;
  }
  .foot {
    justify-content: flex-end;
  }
  @media (max-width: 640px) {
    .editor {
      padding: var(--sp-3) var(--sp-4) var(--sp-6);
    }
    .custom {
      grid-template-columns: 1fr auto;
    }
  }
</style>
