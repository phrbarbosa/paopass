<script lang="ts">
  import brand from "virtual:brand";
  import { AttachmentExportError, EXPORT_FILES_LIMIT, encryptExport, type ExportFile, type SkippedExportFile } from "@paopass/core";
  import Button from "@paopass/ui/components/Button.svelte";
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { download } from "../../lib/clipboard.ts";
  import { friendlyError } from "../../lib/errors.ts";
  import { t, tn } from "../../lib/i18n.svelte.ts";
  import { fmtSize } from "../../lib/items.ts";
  import { withMasterPassword } from "../../lib/reauth.ts";
  import { navigate } from "../../lib/router.svelte.ts";

  type Plan = Awaited<ReturnType<typeof s.exportFilesPlan>>;
  const s = $derived(app.session!);
  // Attachment records (any writer of a shared vault chooses them, sizes included) …
  const stats = $derived.by(() => {
    void app.rev;
    return s.attachmentStats();
  });
  // … and what an export would carry, sized by the server: loaded in the background.
  let plan = $state<Plan | null>(null);
  $effect(() => {
    void app.rev;
    let live = true;
    s.exportFilesPlan()
      .then((p) => live && (plan = p))
      .catch(() => {});
    return () => (live = false);
  });
  const tooBig = $derived(!!plan?.tooBig);
  // On by default when there is something to include (and it fits in one export).
  let includeFiles = $state(true);
  const withFiles = $derived(includeFiles && (plan ? plan.count > 0 && !plan.tooBig : stats.count > 0));
  /** Files of vaults shared with me that the last export left out … */
  let skipped = $state<SkippedExportFile[]>([]);
  /** … and references to a file another item holds, which it left out of their item (the file is in the export). */
  let duplicates = $state<SkippedExportFile[]>([]);
  /** Bitwarden export: shared vaults whose owner I never confirmed are left out unless this is ticked. */
  let bitwardenUnverified = $state(false);
  const leftOut = (l: SkippedExportFile[]) => l.filter((f) => f.reason !== "duplicate");
  const reason = (r: SkippedExportFile["reason"]) =>
    r === "missing" ? t("not on the server") : r === "too_large" ? t("over the export size limit") : t("couldn't be downloaded or opened");
  let exportPw = $state("");
  let exporting = $state(false);
  let progress = $state<{ done: number; total: number } | null>(null);
  let error = $state("");
  const stamp = () => new Date().toISOString().slice(0, 10);
  const base = brand.shortName.toLowerCase().replace(/[^a-z0-9-]+/g, "-");

  const filesLabel = $derived(
    plan
      ? t("Include attachment files ({files}, {size})", {
          files: tn(plan.count, "{n} file", "{n} files"),
          size: fmtSize(plan.bytes),
        })
      : t("Include attachment files"),
  );
  const filesHint = $derived(
    tooBig
      ? t("export.filesTooBig", { limit: fmtSize(EXPORT_FILES_LIMIT) })
      : [
          t("Files are downloaded and decrypted on this device, then go inside the export file."),
          leftOut(plan?.skipped ?? []).length ? tn(leftOut(plan!.skipped).length, "export.sharedSkippedOne", "export.sharedSkipped") : "",
        ]
          .filter(Boolean)
          .join(" "),
  );

  /** Builds the export; with files, downloads and decrypts every attachment first. */
  async function build(): Promise<ExportFile> {
    progress = withFiles ? { done: 0, total: plan?.bytes ?? 0 } : null;
    skipped = [];
    duplicates = [];
    try {
      const r = await s.exportData({ files: withFiles, onProgress: (done, total) => (progress = { done, total }) });
      skipped = leftOut(r.skipped);
      duplicates = r.skipped.filter((f) => f.reason === "duplicate");
      return r.data;
    } catch (e) {
      if (e instanceof AttachmentExportError)
        throw new Error(t("export.fileFailed", { file: e.fileName, item: e.itemTitle }), { cause: e });
      throw e;
    } finally {
      progress = null;
    }
  }
  const message = (e: unknown) => (e instanceof Error && e.cause instanceof AttachmentExportError ? e.message : friendlyError(e));

  /**
   * Every export holds everything this account can read, so it asks for the master password first,
   * like creating an invite: an unlocked vault left unattended must not be copied out in a click.
   * The encrypted one too: its password is chosen by whoever is at the keyboard.
   */
  const stepUp = (o: { title: string; message?: string; confirmLabel?: string; danger?: boolean }) =>
    withMasterPassword(o, async (pw) => {
      await s.confirmMasterPassword(pw);
      return true;
    });

  async function encrypted(e: SubmitEvent) {
    e.preventDefault();
    if (exportPw.length < 8) return (error = t("Use at least 8 characters."));
    error = "";
    if (!(await stepUp({ title: t("Download encrypted export") }))) return;
    exporting = true;
    error = "";
    try {
      download((await encryptExport(await build(), exportPw)) as Uint8Array<ArrayBuffer>, `${base}-export-${stamp()}.ppx`);
      exportPw = "";
    } catch (err) {
      error = message(err);
    } finally {
      exporting = false;
    }
  }
  async function plain() {
    const ok = await stepUp({
      title: t("Download without encryption?"),
      message: `${t("export.plainWarn")} ${t("Confirm with your master password to continue.")}`,
      confirmLabel: t("Download anyway"),
      danger: true,
    });
    if (!ok) return;
    exporting = true;
    error = "";
    try {
      download(JSON.stringify(await build(), null, 2), `${base}-export-${stamp()}.json`, "application/json");
    } catch (err) {
      error = message(err);
    } finally {
      exporting = false;
    }
  }
  async function bitwarden() {
    const { data, summary } = s.exportBitwarden({ includeUnverified: bitwardenUnverified });
    const left = [
      summary.unverified
        ? tn(summary.unverified, "{n} item from shared vaults you haven't verified", "{n} items from shared vaults you haven't verified")
        : "",
      summary.trashed ? tn(summary.trashed, "{n} item in the Trash", "{n} items in the Trash") : "",
      summary.attachments ? tn(summary.attachments, "{n} attachment file", "{n} attachment files") : "",
      summary.passkeys ? tn(summary.passkeys, "{n} passkey", "{n} passkeys") : "",
    ].filter(Boolean);
    const ok = await stepUp({
      title: t("Download without encryption?"),
      message: [
        t("export.bitwardenWarn"),
        left.length ? t("Not included: {list}.", { list: left.join(", ") }) : "",
        t("Confirm with your master password to continue."),
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: t("Download anyway"),
      danger: true,
    });
    if (ok) download(JSON.stringify(data, null, 2), `${base}-bitwarden-${stamp()}.json`, "application/json");
  }
</script>

<Section title={t("Import")} icon="upload" description={t("import.explain")}>
  <div><Button variant="primary" icon="upload" onclick={() => navigate("/import")}>{t("Import passwords")}</Button></div>
</Section>

<Section title={t("Export")} icon="download" description={t("export.explain")}>
  {#if stats.count}
    <Checkbox label={filesLabel} bind:checked={includeFiles} disabled={tooBig || exporting} hint={filesHint} />
  {/if}
  <form class="row" onsubmit={encrypted}>
    <SecretField
      label={t("Password for the export file")}
      bind:value={exportPw}
      autocomplete="new-password"
      required
      minlength={8}
      hint={t("You'll need it to open the file. It isn't your master password.")}
      error={error || undefined}
    />
    <Button variant="primary" type="submit" icon="download" loading={exporting}>{t("Download encrypted export")}</Button>
  </form>
  {#if progress}
    <div class="stack-sm" role="status">
      <progress max={progress.total} value={progress.done}></progress>
      <span class="muted small">
        {t("Downloading attachments: {done} of {total}…", { done: fmtSize(progress.done), total: fmtSize(progress.total) })}
      </span>
    </div>
  {/if}
  {#if skipped.length}
    <div class="stack-sm" role="status">
      <span class="small">{tn(skipped.length, "export.leftOutOne", "export.leftOut")}</span>
      <ul class="small muted">
        {#each skipped as f, i (i)}
          <li>{t("“{file}” in “{item}” ({vault}): {reason}", { file: f.file, item: f.item, vault: f.vault, reason: reason(f.reason) })}</li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if duplicates.length}
    <div class="stack-sm" role="status">
      <span class="small">{tn(duplicates.length, "export.duplicateOne", "export.duplicate")}</span>
      <ul class="small muted">
        {#each duplicates as f, i (i)}
          <li>{t("“{file}” in “{item}” ({vault})", { file: f.file, item: f.item, vault: f.vault })}</li>
        {/each}
      </ul>
    </div>
  {/if}
  <div><Button variant="danger-ghost" onclick={plain} disabled={exporting}>{t("Download unencrypted JSON")}</Button></div>
  <p class="muted small">{t("export.offline")}</p>
</Section>

<Section title={t("Export for another password manager")} icon="download" description={t("export.otherExplain")}>
  <Checkbox
    label={t("Include shared vaults you haven't verified")}
    bind:checked={bitwardenUnverified}
    hint={t("export.bitwardenUnverified")}
  />
  <div><Button variant="danger-ghost" onclick={bitwarden}>{t("Download Bitwarden-compatible JSON (unencrypted)")}</Button></div>
</Section>

<style>
  form.row {
    align-items: flex-end;
  }
  form.row > :global(.field) {
    flex: 1 1 16rem;
  }
  progress {
    width: 100%;
    accent-color: var(--accent);
  }
</style>
