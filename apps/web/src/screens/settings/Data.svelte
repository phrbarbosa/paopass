<script lang="ts">
  import brand from "virtual:brand";
  import { encryptExport } from "@paopass/core";
  import { confirmAction } from "@paopass/ui";
  import Button from "@paopass/ui/components/Button.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { download } from "../../lib/clipboard.ts";
  import { friendlyError } from "../../lib/errors.ts";
  import { t } from "../../lib/i18n.svelte.ts";
  import { navigate } from "../../lib/router.svelte.ts";

  const s = $derived(app.session!);
  let exportPw = $state("");
  let exporting = $state(false);
  let error = $state("");
  const stamp = () => new Date().toISOString().slice(0, 10);
  const base = brand.shortName.toLowerCase().replace(/[^a-z0-9-]+/g, "-");

  async function encrypted(e: SubmitEvent) {
    e.preventDefault();
    if (exportPw.length < 8) return (error = t("Use at least 8 characters."));
    exporting = true;
    error = "";
    try {
      download((await encryptExport(s.exportData(), exportPw)) as Uint8Array<ArrayBuffer>, `${base}-export-${stamp()}.ppx`);
      exportPw = "";
    } catch (err) {
      error = friendlyError(err);
    } finally {
      exporting = false;
    }
  }
  async function plain() {
    const ok = await confirmAction({
      title: t("Download without encryption?"),
      message: t("export.plainWarn"),
      confirmLabel: t("Download anyway"),
      danger: true,
    });
    if (ok) download(JSON.stringify(s.exportData(), null, 2), `${base}-export-${stamp()}.json`, "application/json");
  }
</script>

<Section title={t("Import")} icon="upload" description={t("import.explain")}>
  <div><Button variant="primary" icon="upload" onclick={() => navigate("/import")}>{t("Import passwords")}</Button></div>
</Section>

<Section title={t("Export")} icon="download" description={t("export.explain")}>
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
  <div><Button variant="danger-ghost" onclick={plain}>{t("Download unencrypted JSON")}</Button></div>
</Section>

<style>
  form.row {
    align-items: flex-end;
  }
  form.row > :global(.field) {
    flex: 1 1 16rem;
  }
</style>
