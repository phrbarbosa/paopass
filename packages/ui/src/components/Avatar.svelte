<script lang="ts">
  import type { IconName } from "../icons.ts";
  import Icon from "./Icon.svelte";

  let { text, icon, size = 36 }: { text: string; icon?: IconName; size?: number } = $props();
  // Stable hue per title, rendered with theme-aware lightness (no remote favicons: privacy).
  const hue = $derived([...text].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 8);
  const letter = $derived((text.trim()[0] ?? "?").toUpperCase());
</script>

<span class="av h{hue}" style:--s="{size}px" aria-hidden="true">
  {#if icon}<Icon name={icon} size={Math.round(size * 0.5)} />{:else}{letter}{/if}
</span>

<style>
  .av {
    display: grid;
    place-items: center;
    width: var(--s);
    height: var(--s);
    border-radius: calc(var(--s) * 0.28);
    font-weight: 700;
    font-size: calc(var(--s) * 0.44);
    flex: none;
    color: light-dark(#1d1a17, #f3efea);
  }
  .h0 {
    background: light-dark(#fde2c7, #4a2c10);
  }
  .h1 {
    background: light-dark(#d4ebff, #12324a);
  }
  .h2 {
    background: light-dark(#d6f3dc, #133a22);
  }
  .h3 {
    background: light-dark(#ebe0ff, #33204f);
  }
  .h4 {
    background: light-dark(#ffdde3, #4d1c27);
  }
  .h5 {
    background: light-dark(#d2f1ef, #0f3a38);
  }
  .h6 {
    background: light-dark(#f7eec0, #3f360c);
  }
  .h7 {
    background: light-dark(#e3e6ea, #2c3036);
  }
</style>
