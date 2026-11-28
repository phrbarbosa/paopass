<script lang="ts">
  import { ImportError, importFile, type ImportResult } from "@paopass/core";
  import { app, toast } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";
  import { decryptPgp } from "../lib/platform.ts";

  let { ondone }: { ondone: () => void } = $props();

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
  const total = $derived(result?.report.items ?? 0);
  const vaults = $derived.by(() => {
    void app.rev;
    return app.session?.vaults().filter((v) => v.role !== "read") ?? [];
  });

  async function pick(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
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
    busy = true;
    try {
      result = await importFile(bytes, "auto", { decryptPgp, passphrase: passphrase || undefined });
    } catch (e) {
      if (e instanceof ImportError && (e.code === "encrypted" || e.code === "bad_password")) {
        needsPass = true;
        error = e.code === "bad_password" ? e.message : "";
      } else error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }

  async function run() {
    if (!result || !app.session) return;
    busy = true;
    try {
      const r = await app.session.importResult(result, { mode, targetVaultId: target, onProgress: (d) => (progress = d) });
      toast(t("Imported {n} items", { n: r.created }));
      bytes = null;
      result = null;
      ondone();
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }
</script>

<h1>{t("import.title")}</h1>
<p class="muted">{t("import.explain")}</p>

<div class="card stack">
  <label class="field">
    <span>{t("Choose file")}</span>
    <input type="file" accept=".zip,.json,.csv,.pgp,application/zip,application/json,text/csv" onchange={pick} />
  </label>

  {#if needsPass}
    <form
      class="stack"
      onsubmit={(e) => {
        e.preventDefault();
        void parse();
      }}
    >
      <p class="small">{t("This export is encrypted. Enter the passphrase you chose when exporting.")}</p>
      <label class="field"><span>{t("Export passphrase")}</span><input type="password" autocomplete="off" bind:value={passphrase} /></label>
      <button class="primary" disabled={busy || !passphrase}>{busy ? t("Working…") : t("Continue")}</button>
    </form>
  {/if}

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if result}
    <div class="stack">
      <h2>{fileName}</h2>
      <p>
        <b>{result.report.items}</b>
        {t("items")} · <b>{result.report.vaults}</b>
        {t("vaults")}
        {#if result.report.trashed}
          · {result.report.trashed} {t("in trash")}{/if}
      </p>
      <div class="row wrap">
        {#each Object.entries(result.report.byType) as [ty, n] (ty)}<span class="badge">{ty}: {n}</span>{/each}
      </div>
      {#if result.report.warnings.length}
        <div>
          <h3>{t("Warnings")}</h3>
          <ul class="small">
            {#each result.report.warnings as w (w)}<li>{w}</li>{/each}
          </ul>
        </div>
      {/if}
      <label class="check">
        <input type="radio" bind:group={mode} value="separate" />
        {t("Keep the original vaults")} ({result.vaults.map((v) => v.name).join(", ")})
      </label>
      <label class="check">
        <input type="radio" bind:group={mode} value="merge" />
        {t("Put everything in")}
        <select bind:value={target} style="width:auto" disabled={mode !== "merge"}>
          {#each vaults as v (v.id)}<option value={v.id}>{v.name}</option>{/each}
        </select>
      </label>
      {#if busy && total}<progress max={total} value={progress} style="width:100%"></progress>{/if}
      <button class="primary" disabled={busy} onclick={run}>
        {busy ? t("Working…") : t("Import {n} items", { n: result.report.items })}
      </button>
    </div>
  {/if}
</div>
