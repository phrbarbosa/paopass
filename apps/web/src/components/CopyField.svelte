<script lang="ts">
  import { copySecret } from "../lib/clipboard.ts";
  import { toast } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";

  let { value, secret = false, mono = false, href = "" }: { value: string; secret?: boolean; mono?: boolean; href?: string } = $props();
  let shown = $state(false);
</script>

<span class="val" class:mono={mono || (secret && shown)}>
  {#if secret && !shown}••••••••••••{:else if href}<a {href} target="_blank" rel="noopener noreferrer">{value}</a>{:else}{value}{/if}
</span>
{#if secret}
  <button class="icon ghost small" onclick={() => (shown = !shown)} aria-label={shown ? t("Hide") : t("Show")}>
    {shown ? t("Hide") : t("Show")}
  </button>
{/if}
<button
  class="icon ghost small"
  onclick={async () => {
    await copySecret(value);
    toast(t("Copied — clipboard clears in 30 s"));
  }}
>
  {t("Copy")}
</button>
