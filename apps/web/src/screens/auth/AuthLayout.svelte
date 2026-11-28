<script lang="ts">
  import type { Snippet } from "svelte";
  import brand from "virtual:brand";
  import { i18n } from "../../lib/i18n.svelte.ts";
  import QuickPrefs from "../../components/QuickPrefs.svelte";

  let { children, wide = false }: { children: Snippet; wide?: boolean } = $props();
  const tagline = $derived(i18n.lang === "pt" ? brand.tagline.pt : brand.tagline.en);
</script>

<div class="auth">
  <header class="top">
    <div class="brand">
      <img src="/brand/logo.svg" alt="" width="32" height="32" />
      <span>{brand.name}</span>
    </div>
    <QuickPrefs />
  </header>
  <main class="center" id="main">
    <div class="card" class:wide>
      {@render children()}
    </div>
    {#if tagline}<p class="tag">{tagline}</p>{/if}
    <p class="host">{location.host}</p>
  </main>
</div>

<style>
  .auth {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    background: radial-gradient(1200px 600px at 50% -10%, var(--accent-soft), transparent 70%), var(--bg);
  }
  .top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: calc(var(--sp-3) + var(--safe-top)) var(--sp-4) var(--sp-3);
  }
  .brand {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
    font-weight: 700;
    font-size: var(--fs-lg);
  }
  .center {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: var(--sp-4) var(--sp-4) var(--sp-7);
    gap: var(--sp-3);
  }
  .card {
    width: min(27rem, 100%);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow);
    padding: var(--sp-6);
  }
  .card.wide {
    width: min(36rem, 100%);
  }
  .tag {
    color: var(--muted);
    font-size: var(--fs-sm);
    text-align: center;
  }
  .host {
    font-size: var(--fs-xs);
    color: var(--muted);
  }
  @media (max-width: 480px) {
    .card {
      padding: var(--sp-5) var(--sp-4);
    }
  }
</style>
