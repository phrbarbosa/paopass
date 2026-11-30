<script lang="ts">
  import brand from "virtual:brand";
  import build from "virtual:build-info";
  import Section from "@paopass/ui/components/Section.svelte";
  import { fmtDate, i18n, t } from "../../lib/i18n.svelte.ts";
  // The family guide lives with the source code (docs/using-paopass*.md), at the commit this
  // vault was built from, so it describes the version in use.
  const guideUrl = $derived(
    `${brand.sourceUrl.replace(/\/$/, "")}/blob/${build.commit || "main"}/docs/using-paopass${i18n.lang === "pt" ? ".pt-BR" : ""}.md`,
  );
</script>

<Section title={brand.name} icon="info">
  <dl class="kv">
    <div>
      <dt>{t("Version")}</dt>
      <dd>{build.version}</dd>
    </div>
    <div>
      <dt>{t("Build")}</dt>
      <dd class="mono">{build.commit ? build.commit.slice(0, 12) : "—"} · {fmtDate(Date.parse(build.builtAt))}</dd>
    </div>
    <div>
      <dt>{t("Server")}</dt>
      <dd>{location.host}</dd>
    </div>
  </dl>
  <p class="small muted">{t("about.verify")} <a href="/build-info.json" target="_blank" rel="noopener">build-info.json</a></p>
</Section>

<Section title={t("Open source")} icon="terminal">
  <p class="small">
    {t("Powered by PaoPass")} · {t("about.license")}
    <a href={brand.sourceUrl} target="_blank" rel="noopener noreferrer">{t("Source code")}</a>
  </p>
  <p class="small">
    <a href="/.well-known/security.txt" target="_blank" rel="noopener">{t("Report a security issue")}</a>
  </p>
</Section>

<Section title={t("Help")} icon="help">
  <p class="small">
    <a href={guideUrl} target="_blank" rel="noopener noreferrer">{t("Your account in five minutes (guide)")}</a>
  </p>
  {#if brand.supportUrl}
    <p class="small">
      <a href={brand.supportUrl} target="_blank" rel="noopener noreferrer">{t("Get help with {name}", { name: brand.name })}</a>
    </p>
  {/if}
</Section>

<style>
  .kv {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .kv div {
    display: grid;
    grid-template-columns: 8rem 1fr;
    gap: var(--sp-3);
  }
  dt {
    color: var(--muted);
    font-size: var(--fs-sm);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
