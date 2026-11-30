<script lang="ts">
  import { ImportError, importFile, type ImportResult, type ItemType } from "@paopass/core";
  import { type IconName } from "@paopass/ui";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Segmented from "@paopass/ui/components/Segmented.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { friendlyError } from "../lib/errors.ts";
  import { t, tn, vaultName } from "../lib/i18n.svelte.ts";
  import { fmtSize, typeLabel } from "../lib/items.ts";
  import { decryptPgp } from "../lib/platform.ts";
  import { navigate, route } from "../lib/router.svelte.ts";

  type Source = "protonpass" | "bitwarden" | "browser" | "paopass";
  const sources = $derived<{ id: Source; name: string; icon: IconName; steps: string }[]>([
    { id: "protonpass", name: "Proton Pass", icon: "shield", steps: t("import.howProton") },
    { id: "bitwarden", name: "Bitwarden / Vaultwarden", icon: "shield", steps: t("import.howBitwarden") },
    { id: "browser", name: t("Chrome, Edge or Firefox"), icon: "globe", steps: t("import.howBrowser") },
    { id: "paopass", name: t("Another PaoPass server"), icon: "vault", steps: t("import.howPaoPass") },
  ]);
  const welcome = route.query.get("welcome") === "1";
  let source = $state<Source>("protonpass");
  let bytes = $state<Uint8Array | null>(null);
  let fileName = $state("");
  let passphrase = $state("");
  let needsPass = $state(false);
  let result = $state<ImportResult | null>(null);
  let error = $state("");
  let busy = $state(false);
  let mode = $state<"separate" | "merge">("separate");
  let target = $state(app.session?.personalVaultId ?? "");
  let progress = $state(0);
  let done = $state<{
    created: number;
    trashed: number;
    files?: number;
    filesNotRestored?: number;
    filesAmbiguous?: number;
    skippedUnverified?: number;
  } | null>(null);
  /** Vaults the export marks as never verified by its author: skipped unless this is ticked. */
  let includeUnverified = $state(false);
  /** Whether this server stores attachments; asked only when the file carries some. */
  let canAttach = $state<boolean | null>(null);
  let dragging = $state(false);
  /** Where "Keep the original vaults" puts each vault: an existing one of mine (never a shared one) or a new one. */
  let targets = $state<Awaited<ReturnType<NonNullable<typeof app.session>["importTargets"]>>>([]);
  $effect(() => {
    const r = result;
    const all = includeUnverified;
    void app.rev;
    targets = [];
    if (!r || !app.session) return;
    let live = true;
    app.session
      .importTargets(r, { includeUnverified: all })
      .then((x) => live && (targets = x))
      .catch(() => {});
    return () => (live = false);
  });
  /** The files that will be uploaded: none from vaults left out, nor those claimed by more than one item. */
  const uploads = $derived.by(() => {
    let count = 0;
    let bytes = 0;
    for (const v of result?.vaults ?? [])
      if (includeUnverified || !v.unverified)
        for (const f of (v.files ?? []).flat()) {
          count++;
          bytes += f.bytes.length;
        }
    return { count, bytes };
  });
  const total = $derived((result?.report.items ?? 0) - (includeUnverified ? 0 : (result?.report.unverified?.items ?? 0)));
  const vaults = $derived.by(() => {
    void app.rev;
    return app.session?.vaults().filter((v) => v.role !== "read") ?? [];
  });
  const current = $derived(sources.find((s) => s.id === source)!);

  async function load(f: File) {
    fileName = f.name;
    bytes = new Uint8Array(await f.arrayBuffer());
    passphrase = "";
    needsPass = false;
    await parse();
  }
  async function parse() {
    if (!bytes) return;
    error = "";
    result = null;
    includeUnverified = false;
    busy = true;
    try {
      result = await importFile(bytes, "auto", { decryptPgp, passphrase: passphrase || undefined });
      canAttach = result.report.files ? await app.session!.attachmentsEnabled().catch(() => false) : null;
    } catch (e) {
      if (e instanceof ImportError && (e.code === "encrypted" || e.code === "bad_password")) {
        needsPass = true;
        error = e.code === "bad_password" ? t("That passphrase didn't open the file.") : "";
      } else if (e instanceof ImportError)
        error =
          e.code === "unsupported"
            ? t("This file format isn't supported. Check the export steps above.")
            : t("The file looks damaged. Export it again.");
      else error = friendlyError(e);
    } finally {
      busy = false;
    }
  }
  async function runImport() {
    if (!result || !app.session) return;
    busy = true;
    error = "";
    try {
      done = await app.session.importResult(result, {
        mode,
        targetVaultId: target,
        includeUnverified,
        onProgress: (d) => (progress = d),
      });
      bytes = null;
      result = null;
    } catch (e) {
      error = friendlyError(e);
    } finally {
      busy = false;
    }
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    const f = e.dataTransfer?.files[0];
    if (f) void load(f);
  }
</script>

<div class="page">
  <div class="page-head">
    <h1 tabindex="-1">{welcome ? t("Welcome! Bring your passwords") : t("import.title")}</h1>
    <p>{t("import.explain")}</p>
  </div>

  {#if done}
    <Section title={t("Import finished")} icon="check-circle">
      <p>
        {tn(done.created, "{n} item imported.", "{n} items imported.")}{#if done.trashed}
          {tn(done.trashed, "{n} went to Trash, as in the original.", "{n} went to Trash, as in the original.")}{/if}
        {#if done.files}{tn(done.files, "{n} attachment file restored.", "{n} attachment files restored.")}{/if}
      </p>
      {#if done.skippedUnverified}
        <p class="tip">
          <Icon name="warning" size={16} />{tn(done.skippedUnverified, "import.unverifiedSkippedOne", "import.unverifiedSkipped")}
        </p>
      {/if}
      {#if done.filesNotRestored}
        <p class="tip" role="alert">
          <Icon name="warning" size={16} />{tn(done.filesNotRestored, "import.filesNotRestoredOne", "import.filesNotRestored")}
        </p>
      {/if}
      {#if done.filesAmbiguous}
        <p class="tip" role="alert">
          <Icon name="warning" size={16} />{tn(done.filesAmbiguous, "import.filesAmbiguousOne", "import.filesAmbiguous")}
        </p>
      {/if}
      <p class="tip"><Icon name="warning" size={16} />{t("import.deleteFile")}</p>
      <div class="row">
        <Button variant="primary" onclick={() => navigate("/items")}>{t("See my items")}</Button><Button
          variant="ghost"
          onclick={() => (done = null)}
        >
          {t("Import another file")}
        </Button>
      </div>
    </Section>
  {:else}
    <Section title={t("1. Where are your passwords now?")}>
      <div class="sources" role="radiogroup" aria-label={t("Source")}>
        {#each sources as s (s.id)}
          <button type="button" role="radio" aria-checked={source === s.id} class="src" onclick={() => (source = s.id)}>
            <Icon name={s.icon} /><span>{s.name}</span>
          </button>
        {/each}
      </div>
      <div class="how">
        <h3>{t("How to export from {app}", { app: current.name })}</h3>
        <p class="small">{current.steps}</p>
      </div>
    </Section>

    <Section title={t("2. Choose the exported file")}>
      <label
        class="drop"
        class:dragging
        ondragover={(e) => (e.preventDefault(), (dragging = true))}
        ondragleave={() => (dragging = false)}
        ondrop={drop}
      >
        <Icon name="upload" size={28} />
        <span><strong>{fileName || t("Choose a file")}</strong> {t("or drop it here")}</span>
        <span class="muted xsmall">ZIP, JSON, CSV, PGP, PPX</span>
        <input
          type="file"
          class="sr-only"
          accept=".zip,.json,.csv,.pgp,.ppx,application/zip,application/json,text/csv"
          onchange={(e) => e.currentTarget.files?.[0] && load(e.currentTarget.files[0])}
        />
      </label>
      {#if needsPass}
        <form class="stack" onsubmit={(e) => (e.preventDefault(), void parse())}>
          <SecretField
            label={t("Export passphrase")}
            bind:value={passphrase}
            autocomplete="off"
            required
            hint={t("This export is encrypted. Enter the passphrase you chose when exporting.")}
          />
          <div><Button variant="primary" type="submit" loading={busy} disabled={!passphrase}>{t("Open file")}</Button></div>
        </form>
      {/if}
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
    </Section>

    {#if result}
      <Section title={t("3. Check and import")} icon="check-circle">
        <p>
          <strong>{tn(result.report.items, "{n} item", "{n} items")}</strong>
          {t("in")} <strong>{tn(result.report.vaults, "{n} vault", "{n} vaults")}</strong>
          {#if result.report.trashed}· {tn(result.report.trashed, "{n} in trash", "{n} in trash")}{/if}
        </p>
        <div class="row">
          {#each Object.entries(result.report.byType) as [ty, n] (ty)}<Badge>{typeLabel(ty as ItemType)}: {n}</Badge>{/each}
        </div>
        {#if uploads.count}
          <p class="small" class:tip={canAttach === false}>
            {#if canAttach === false}<Icon name="warning" size={16} />{/if}
            {canAttach === false
              ? t("import.filesNoStorage", { n: uploads.count, size: fmtSize(uploads.bytes) })
              : t("import.filesWillUpload", { n: uploads.count, size: fmtSize(uploads.bytes) })}
          </p>
        {/if}
        {#if result.report.ambiguousFiles}
          <p class="small tip" role="alert">
            <Icon name="warning" size={16} />{tn(result.report.ambiguousFiles, "import.filesAmbiguousOne", "import.filesAmbiguous")}
          </p>
        {/if}
        {#if result.report.unverified}
          <div class="tip stack-sm" role="alert">
            <p>
              <Icon name="warning" size={16} />{tn(result.report.unverified.vaults, "import.unverifiedOne", "import.unverified", {
                names: result.vaults
                  .filter((v) => v.unverified)
                  .map((v) => `“${v.name}”`)
                  .join(", "),
                items: result.report.unverified.items,
              })}
            </p>
            <Checkbox label={t("Import them anyway")} bind:checked={includeUnverified} disabled={busy} />
          </div>
        {/if}
        {#if result.report.warnings.length}
          <details class="warns">
            <summary>{tn(result.report.warnings.length, "{n} note about this import", "{n} notes about this import")}</summary>
            <ul class="small">
              {#each result.report.warnings as w, i (i)}<li>{w}</li>{/each}
            </ul>
          </details>
        {/if}
        <Segmented
          label={t("Where to put them")}
          bind:value={mode}
          options={[
            { value: "separate", label: t("Keep the original vaults") },
            { value: "merge", label: t("Everything in one vault") },
          ]}
        />
        {#if mode === "separate"}
          <ul class="small targets">
            {#each targets as v, i (i)}
              <li>
                <strong>{v.name}</strong> ({tn(v.items, "{n} item", "{n} items")}) →
                {#if v.into}{t("into your vault “{name}”", {
                    name: vaultName({ kind: v.into.vaultId === app.session?.personalVaultId ? "personal" : "shared", name: v.into.name }),
                  })}{:else}{t("a new vault, only yours")}{/if}
              </li>
            {/each}
          </ul>
        {:else}
          <Select label={t("Vault")} bind:value={target} options={vaults.map((v) => ({ value: v.id, label: vaultName(v) }))} />
        {/if}
        {#if busy && total}
          <div class="stack-sm" role="status">
            <progress max={total} value={progress}></progress>
            <span class="muted small">{t("Encrypting and saving {n} of {total}…", { n: progress, total })}</span>
          </div>
        {/if}
        <div>
          <Button variant="primary" size="lg" icon="upload" loading={busy} onclick={runImport}>
            {tn(total, "Import {n} item", "Import {n} items")}
          </Button>
        </div>
      </Section>
    {/if}
  {/if}
</div>

<style>
  .targets {
    margin: 0;
    padding-left: 1.2rem;
  }
  .sources {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    gap: var(--sp-2);
  }
  .src {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    cursor: pointer;
    text-align: left;
    font-weight: 560;
    min-height: 3rem;
  }
  .src[aria-checked="true"] {
    border-color: var(--accent);
    background: var(--accent-soft);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .how {
    padding: var(--sp-3) var(--sp-4);
    background: var(--surface-2);
    border-radius: var(--radius);
    white-space: pre-line;
  }
  .how h3 {
    font-size: var(--fs-sm);
    margin-bottom: var(--sp-1);
  }
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-6) var(--sp-4);
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-lg);
    cursor: pointer;
    text-align: center;
    color: var(--muted);
  }
  .drop strong {
    color: var(--accent-text);
  }
  .drop.dragging,
  .drop:focus-within {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .warns summary {
    cursor: pointer;
    font-size: var(--fs-sm);
    font-weight: 560;
  }
  progress {
    width: 100%;
    accent-color: var(--accent);
  }
  .tip {
    display: flex;
    gap: var(--sp-2);
    padding: var(--sp-3);
    background: var(--warn-soft);
    border-radius: var(--radius);
    font-size: var(--fs-sm);
  }
</style>
