<script lang="ts">
  import type { Snippet } from "svelte";
  import type { IconName } from "../icons.ts";
  import Icon from "./Icon.svelte";

  let { icon, title, body, children }: { icon: IconName; title: string; body?: string; children?: Snippet } = $props();
</script>

<div class="empty">
  <div class="ico"><Icon name={icon} size={28} /></div>
  <h2>{title}</h2>
  {#if body}<p>{body}</p>{/if}
  {#if children}<div class="row">{@render children()}</div>{/if}
</div>

<style>
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--sp-3);
    padding: var(--sp-7) var(--sp-4);
    max-width: 26rem;
    margin: 0 auto;
  }
  .ico {
    display: grid;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  h2 {
    font-size: var(--fs-lg);
  }
  p {
    color: var(--muted);
    font-size: var(--fs-sm);
  }
  .row {
    justify-content: center;
  }
</style>
