<script lang="ts">
  import { parseTotp, totp } from "@paopass/core";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import { copy } from "../lib/clipboard.ts";
  import { t } from "../lib/i18n.svelte.ts";

  let { uri, label = t("One-time code") }: { uri: string; label?: string } = $props();
  let code = $state("");
  let remaining = $state(30);
  let period = $state(30);
  let invalid = $state(false);

  async function tick() {
    try {
      const p = parseTotp(uri);
      period = p.period;
      const r = await totp(p);
      code = r.code;
      remaining = r.remaining;
      invalid = false;
    } catch {
      invalid = true;
    }
  }
  $effect(() => {
    void uri;
    void tick();
    const h = setInterval(() => void tick(), 1000);
    return () => clearInterval(h);
  });
  const pretty = $derived(code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code);
  const frac = $derived(remaining / period);
</script>

{#if invalid}
  <span class="muted small">{t("Invalid one-time code setup")}</span>
{:else}
  <span class="totp">
    <span class="code mono" aria-live="off">{pretty}</span>
    <svg class="ring" class:low={remaining <= 5} viewBox="0 0 36 36" width="22" height="22" aria-hidden="true">
      <circle cx="18" cy="18" r="15" fill="none" stroke-width="4" class="bg" />
      <circle
        cx="18"
        cy="18"
        r="15"
        fill="none"
        stroke-width="4"
        class="fg"
        stroke-dasharray="94.25"
        stroke-dashoffset={94.25 * (1 - frac)}
      />
    </svg>
    <span class="sr-only">{t("{n} seconds left", { n: remaining })}</span>
    <IconButton size="sm" icon="copy" label="{t('Copy')} {label}" onclick={() => copy(code, label)} />
  </span>
{/if}

<style>
  .totp {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
  }
  .code {
    font-size: var(--fs-lg);
    font-weight: 650;
    letter-spacing: 0.06em;
    font-variant-numeric: tabular-nums;
  }
  .ring {
    transform: rotate(-90deg);
  }
  .bg {
    stroke: var(--border);
  }
  .fg {
    stroke: var(--accent);
    transition: stroke-dashoffset 1s linear;
  }
  .low .fg {
    stroke: var(--danger);
  }
</style>
