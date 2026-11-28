<script lang="ts" generics="T extends string">
  import type { IconName } from "../icons.ts";
  import Icon from "./Icon.svelte";

  let {
    label,
    value = $bindable(),
    options,
    onchange,
  }: { label: string; value: T; options: { value: T; label: string; icon?: IconName }[]; onchange?: (v: T) => void } = $props();
  let group: HTMLDivElement;

  function pick(v: T) {
    value = v;
    onchange?.(v);
  }
  function onKey(e: KeyboardEvent) {
    const i = options.findIndex((o) => o.value === value);
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = options[(i + d + options.length) % options.length]!;
    pick(next.value);
    group.querySelector<HTMLButtonElement>(`[data-v="${CSS.escape(next.value)}"]`)?.focus();
  }
</script>

<div class="seg" role="radiogroup" aria-label={label} bind:this={group} onkeydown={onKey} tabindex="-1">
  {#each options as o (o.value)}
    <button
      type="button"
      role="radio"
      aria-checked={o.value === value}
      tabindex={o.value === value ? 0 : -1}
      data-v={o.value}
      onclick={() => pick(o.value)}
    >
      {#if o.icon}<Icon name={o.icon} size={16} />{/if}<span>{o.label}</span>
    </button>
  {/each}
</div>

<style>
  .seg {
    display: inline-flex;
    padding: 3px;
    gap: 2px;
    background: var(--surface-2);
    border-radius: var(--radius);
    border: 1px solid var(--border);
    flex-wrap: wrap;
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    border: 0;
    background: transparent;
    padding: 0 var(--sp-3);
    min-height: 2rem;
    border-radius: var(--radius-sm);
    font-size: var(--fs-sm);
    color: var(--muted);
    cursor: pointer;
  }
  button[aria-checked="true"] {
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
    box-shadow: var(--shadow);
  }
</style>
