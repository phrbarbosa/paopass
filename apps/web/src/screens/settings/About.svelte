<script lang="ts">
  import brand from "virtual:brand";
  import build from "virtual:build-info";
  import Section from "@paopass/ui/components/Section.svelte";
  import { fmtDate, t } from "../../lib/i18n.svelte.ts";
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

{#if brand.supportUrl}
  <Section title={t("Help")} icon="help">
    <p class="small">
      <a href={brand.supportUrl} target="_blank" rel="noopener noreferrer">{t("Get help with {name}", { name: brand.name })}</a>
    </p>
  </Section>
{/if}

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
