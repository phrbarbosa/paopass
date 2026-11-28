<script lang="ts">
  import { ITEM_TYPES, parseTotp, type CustomField, type ItemPayload, type ItemType } from "@paopass/core";
  import { untrack } from "svelte";
  import Generator from "./Generator.svelte";
  import { t } from "../lib/i18n.ts";
  import { TYPE_ICON, TYPE_LABEL, blank } from "../lib/types.ts";

  let {
    initial,
    isNew,
    vaults,
    vaultId = $bindable(),
    onsave,
    oncancel,
  }: {
    initial: ItemPayload;
    isNew: boolean;
    vaults: { id: string; name: string; writable: boolean }[];
    vaultId: string;
    onsave: (p: ItemPayload) => Promise<void>;
    oncancel: () => void;
  } = $props();

  // The draft is edited generically across item types (fields differ per type).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Draft = any;
  // Work on a deep copy so Cancel really cancels.
  let p = $state<Draft>(untrack(() => structuredClone($state.snapshot(initial))));
  let showGen = $state(false);
  let busy = $state(false);
  let error = $state("");
  const totpError = $derived.by(() => {
    if (p.type !== "login" || !p.totp) return "";
    try {
      parseTotp(p.totp);
      return "";
    } catch (e) {
      return String((e as Error).message);
    }
  });

  function changeType(type: ItemType) {
    const b = blank(type) as Draft;
    p = { ...b, title: p.title, note: p.note, fields: p.fields, favorite: p.favorite, folder: p.folder };
  }

  function addField() {
    p.fields = [...(p.fields ?? []), { name: "", kind: "text", value: "" } satisfies CustomField];
  }

  async function save(ev: Event) {
    ev.preventDefault();
    if (totpError) return;
    busy = true;
    error = "";
    try {
      const out: Draft = $state.snapshot(p);
      if (out.urls) out.urls = out.urls.filter((u: { url: string }) => u.url.trim());
      if (out.fields) out.fields = out.fields.filter((f: CustomField) => f.name.trim() || f.value.trim());
      for (const k of Object.keys(out)) if (out[k] === "" || (Array.isArray(out[k]) && out[k].length === 0)) delete out[k];
      if (out.type === "login" && initial.type === "login" && out.password !== initial.password) out.passwordUpdatedAt = Date.now();
      out.title ||= "Untitled";
      await onsave(out as ItemPayload);
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }

  const text = (label: string, key: string, o: { type?: string; mono?: boolean; auto?: string } = {}) => ({ label, key, ...o });
  const FIELDS: Record<ItemType, ReturnType<typeof text>[]> = {
    login: [text("Username", "username", { auto: "off" }), text("E-mail", "email", { type: "email" })],
    note: [],
    card: [
      text("Cardholder", "cardholder"),
      text("Card number", "number", { mono: true }),
      text("Expiry month", "expMonth"),
      text("Expiry year", "expYear"),
      text("Security code", "cvv", { type: "password" }),
      text("PIN", "pin", { type: "password" }),
      text("Brand", "brand"),
    ],
    identity: [
      text("Full name", "fullName"),
      text("First name", "firstName"),
      text("Last name", "lastName"),
      text("E-mail", "email", { type: "email" }),
      text("Phone", "phone", { type: "tel" }),
      text("Birthdate", "birthdate", { type: "date" }),
      text("Company", "company"),
      text("Job title", "jobTitle"),
      text("Address", "address1"),
      text("City", "city"),
      text("State", "state"),
      text("Postal code", "postalCode"),
      text("Country", "country"),
    ],
    sshKey: [text("Public key", "publicKey", { mono: true }), text("Fingerprint", "fingerprint", { mono: true })],
    wifi: [text("Network name (SSID)", "ssid"), text("Password", "password", { type: "password" }), text("Security", "security")],
    alias: [text("Alias address", "address", { type: "email", mono: true })],
    custom: [],
  };
</script>

<form class="stack" onsubmit={save}>
  <div class="row wrap">
    {#if isNew}
      <select aria-label={t("Type")} value={p.type} onchange={(e) => changeType(e.currentTarget.value as ItemType)} style="width:auto">
        {#each ITEM_TYPES.filter((x) => x !== "alias") as ty (ty)}<option value={ty}>{TYPE_ICON[ty]} {t(TYPE_LABEL[ty])}</option>{/each}
      </select>
    {/if}
    {#if vaults.length > 1}
      <select aria-label={t("Vaults")} bind:value={vaultId} style="width:auto">
        {#each vaults.filter((v) => v.writable) as v (v.id)}<option value={v.id}>{v.name}</option>{/each}
      </select>
    {/if}
    <span class="spacer"></span>
    <label class="check"><input type="checkbox" bind:checked={p.favorite} /> ★ {t("Favorite")}</label>
  </div>

  <label class="field"><span>{t("Title")}</span><input required bind:value={p.title} /></label>

  {#each FIELDS[p.type as ItemType] as f (f.key)}
    <label class="field">
      <span>{t(f.label)}</span><input
        type={f.type ?? "text"}
        class:mono={f.mono}
        autocomplete="off"
        spellcheck="false"
        bind:value={p[f.key]}
      />
    </label>
  {/each}

  {#if p.type === "login"}
    <label class="field">
      <span>{t("Password")}</span>
      <div class="row">
        <input type="text" class="mono" autocomplete="off" spellcheck="false" bind:value={p.password} />
        <button type="button" onclick={() => (showGen = !showGen)}>{t("Generate")}</button>
      </div>
    </label>
    {#if showGen}
      <div class="card">
        <Generator
          onuse={(pw) => {
            p.password = pw;
            showGen = false;
          }}
        />
      </div>
    {/if}
    <fieldset class="stack" style="border:none;padding:0;margin:0">
      <legend class="small muted" style="margin-bottom:.3rem">{t("Websites")}</legend>
      {#each p.urls ?? [] as u, i (i)}
        <div class="row">
          <input type="url" inputmode="url" placeholder="https://" bind:value={u.url} />
          <button
            type="button"
            class="ghost"
            onclick={() => (p.urls = p.urls.filter((_: unknown, j: number) => j !== i))}
            aria-label={t("Delete")}
          >
            ✕
          </button>
        </div>
      {/each}
      <button type="button" class="ghost small" style="align-self:flex-start" onclick={() => (p.urls = [...(p.urls ?? []), { url: "" }])}>
        + {t("Add website")}
      </button>
    </fieldset>
    <label class="field">
      <span>{t("One-time code (TOTP)")}</span>
      <input class="mono" placeholder={t("TOTP secret or otpauth:// URI")} autocomplete="off" spellcheck="false" bind:value={p.totp} />
      {#if totpError}<span class="error">{totpError}</span>{/if}
    </label>
  {/if}

  {#if p.type === "sshKey"}
    <label class="field">
      <span>{t("Private key")}</span><textarea class="mono" spellcheck="false" bind:value={p.privateKey}></textarea>
    </label>
  {/if}

  <label class="field"><span>{t("Notes")}</span><textarea bind:value={p.note}></textarea></label>
  <label class="field"><span>{t("Folder")}</span><input bind:value={p.folder} /></label>

  <fieldset class="stack" style="border:none;padding:0;margin:0">
    <legend class="small muted" style="margin-bottom:.3rem">{t("Custom fields")}</legend>
    {#each p.fields ?? [] as f, i (i)}
      <div class="row wrap">
        <input style="flex:1 1 8rem" placeholder={t("Field name")} bind:value={f.name} />
        <select style="width:auto" bind:value={f.kind}>
          <option value="text">text</option><option value="hidden">hidden</option><option value="totp">totp</option>
          <option value="url">url</option><option value="email">e-mail</option><option value="phone">phone</option><option value="date">
            date
          </option>
        </select>
        <input style="flex:2 1 10rem" class:mono={f.kind === "hidden" || f.kind === "totp"} placeholder={t("Value")} bind:value={f.value} />
        <button
          type="button"
          class="ghost"
          onclick={() => (p.fields = p.fields.filter((_: unknown, j: number) => j !== i))}
          aria-label={t("Delete")}
        >
          ✕
        </button>
      </div>
    {/each}
    <button type="button" class="ghost small" style="align-self:flex-start" onclick={addField}>+ {t("Add field")}</button>
  </fieldset>

  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="row">
    <span class="spacer"></span>
    <button type="button" onclick={oncancel}>{t("Cancel")}</button>
    <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Save")}</button>
  </div>
</form>
