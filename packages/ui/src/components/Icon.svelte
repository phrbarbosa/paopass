<script lang="ts">
  import { ICONS, type IconName } from "../icons.ts";

  let { name, size = 18, label, class: cls = "" }: { name: IconName; size?: number; label?: string; class?: string } = $props();
  const node = $derived(ICONS[name]);
</script>

<svg
  class="icon {cls}"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
  focusable="false"
>
  {#each node as [tag, attrs], i (i)}
    <svelte:element this={tag} {...attrs} />
  {/each}
</svg>

<style>
  .icon {
    flex: none;
  }
</style>
