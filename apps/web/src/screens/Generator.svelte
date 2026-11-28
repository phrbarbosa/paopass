<script lang="ts">
  import Section from "@paopass/ui/components/Section.svelte";
  import GeneratorPanel from "../components/GeneratorPanel.svelte";
  import { t } from "../lib/i18n.svelte.ts";
</script>

<div class="page">
  <div class="page-head">
    <h1 tabindex="-1">{t("Password generator")}</h1>
    <p>{t("generator.explain")}</p>
  </div>
  <Section><GeneratorPanel /></Section>
</div>
