<script lang="ts">
  import { parseTotp, totp } from "@paopass/core";
  import { onDestroy } from "svelte";
  import { copySecret } from "../lib/clipboard.ts";
  import { toast } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";

  let { uri }: { uri: string } = $props();
  let code = $state("");
  let remaining = $state(0);
  let period = $state(30);
  let error = $state("");

  async function tick() {
    try {
      const p = parseTotp(uri);
      period = p.period;
      const r = await totp(p);
      code = r.code;
      remaining = r.remaining;
      error = "";
    } catch (e) {
      error = String((e as Error).message);
    }
  }
  void tick();
  const h = setInterval(tick, 1000);
  onDestroy(() => clearInterval(h));
  const pretty = $derived(
    code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code,
  );
</script>

{#if error}
  <span class="error small">{error}</span>
{:else}
  <span class="val mono" style="font-size:1.15rem;letter-spacing:.06em">{pretty}</span>
  <svg width="18" height="18" viewBox="0 0 36 36" aria-label="{remaining}s">
    <circle cx="18" cy="18" r="15" fill="none" stroke="var(--line)" stroke-width="4" />
    <circle
      cx="18"
      cy="18"
      r="15"
      fill="none"
      stroke={remaining <= 5 ? "var(--danger)" : "var(--accent)"}
      stroke-width="4"
      stroke-dasharray="94.2"
      stroke-dashoffset={94.2 * (1 - remaining / period)}
      transform="rotate(-90 18 18)"
    />
  </svg>
  <button
    class="icon ghost small"
    onclick={async () => {
      await copySecret(code);
      toast(t("Copied — clipboard clears in 30 s"));
    }}
  >
    {t("Copy")}
  </button>
{/if}
