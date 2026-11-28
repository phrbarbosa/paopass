<script lang="ts">
  import type { AliasInfo } from "@paopass/core";
  import CopyField from "../components/CopyField.svelte";
  import { app, toast } from "../lib/app.svelte.ts";
  import { fmtDate, t } from "../lib/i18n.ts";

  const s = $derived(app.session!);
  let domain = $state<string | null>(null);
  let list = $state<AliasInfo[]>([]);
  let prefix = $state("");
  let note = $state("");
  let busy = $state(false);
  let loaded = $state(false);

  async function load() {
    try {
      const r = await s.aliases();
      domain = r.domain;
      list = r.aliases;
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      loaded = true;
    }
  }
  void load();

  async function create(mode: "random" | "custom") {
    busy = true;
    try {
      const r = await s.createAlias({ mode, prefix: mode === "custom" ? prefix : undefined, note: note || undefined });
      await navigator.clipboard.writeText(r.address).catch(() => {});
      toast(`${r.address} — ${t("Copied — clipboard clears in 30 s")}`);
      prefix = note = "";
      await load();
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      busy = false;
    }
  }

  async function toggle(a: AliasInfo) {
    await s.setAliasEnabled(a.address, !a.enabled);
    await load();
  }

  async function remove(a: AliasInfo) {
    if (!confirm(`${t("Delete")} ${a.address}?\n${t("alias.deleteWarn")}`)) return;
    await s.deleteAlias(a.address);
    await load();
  }
</script>

<h1>{t("E-mail aliases")}</h1>
<p class="muted">{t("aliases.explain")}</p>

{#if loaded && !domain}
  <div class="card"><p style="margin:0">{t("aliases.disabled")}</p></div>
{:else if domain}
  <div class="card stack">
    <div class="row wrap">
      <button class="primary" disabled={busy} onclick={() => create("random")}>+ {t("Random alias")}</button>
      <span class="muted small">{t("or")}</span>
      <input style="flex:1 1 10rem;width:auto" placeholder={t("prefix, e.g. netflix")} bind:value={prefix} maxlength="32" />
      <span class="mono small muted">.xxxxx@{domain}</span>
      <button disabled={busy || !prefix.trim()} onclick={() => create("custom")}>{t("Create")}</button>
    </div>
    <input placeholder={t("Where will you use it? (encrypted note)")} bind:value={note} />
  </div>

  <div class="card" style="margin-top:1rem">
    <table class="table">
      <tbody>
        {#each list as a (a.address)}
          <tr class:muted={!a.enabled}>
            <td>
              <div class="row"><CopyField value={a.address} mono /></div>
              <span class="small muted">→ {a.destination}</span>
            </td>
            <td class="small muted">{a.forwarded} {t("forwarded")} · {a.blocked} {t("blocked")}<br />{fmtDate(a.lastForwardedAt)}</td>
            <td style="text-align:right;white-space:nowrap">
              <button class="small" onclick={() => toggle(a)}>{a.enabled ? t("Disable") : t("Enable")}</button>
              <button class="small danger" onclick={() => remove(a)}>{t("Delete")}</button>
            </td>
          </tr>
        {:else}
          <tr><td class="muted">{t("No aliases yet")}</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
