<script lang="ts">
  import Button from "@paopass/ui/components/Button.svelte";
  import EmptyState from "@paopass/ui/components/EmptyState.svelte";
  import { t } from "../lib/i18n.svelte.ts";
  import { navigate } from "../lib/router.svelte.ts";
</script>

<div class="page">
  <h1 class="sr-only" tabindex="-1">{t("Page not found")}</h1>
  <EmptyState icon="info" title={t("Page not found")} body={t("This address doesn't exist in your vault.")}>
    <Button variant="primary" onclick={() => navigate("/items")}>{t("Go to my items")}</Button>
  </EmptyState>
</div>
