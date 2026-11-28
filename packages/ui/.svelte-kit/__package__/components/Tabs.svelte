<script lang="ts" generics="T extends string">
  import type { Snippet } from "svelte";
  import { uid } from "../ids.ts";

  let {
    label,
    value = $bindable(),
    tabs,
    children,
  }: { label: string; value: T; tabs: { id: T; label: string }[]; children: Snippet<[T]> } = $props();
  const base = uid("tabs");
  let list: HTMLDivElement;

  function onKey(e: KeyboardEvent) {
    const i = tabs.findIndex((t) => t.id === value);
    let n = i;
    if (e.key === "ArrowRight") n = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = tabs.length - 1;
    else return;
    e.preventDefault();
    value = tabs[n]!.id;
    list.querySelectorAll<HTMLButtonElement>('[role="tab"]')[n]?.focus();
  }
</script>

<div class="tablist" role="tablist" aria-label={label} bind:this={list} onkeydown={onKey} tabindex="-1">
  {#each tabs as t (t.id)}
    <button
      type="button"
      role="tab"
      id="{base}-{t.id}"
      aria-selected={t.id === value}
      aria-controls="{base}-panel"
      tabindex={t.id === value ? 0 : -1}
      onclick={() => (value = t.id)}
    >
      {t.label}
    </button>
  {/each}
</div>
<div role="tabpanel" id="{base}-panel" aria-labelledby="{base}-{value}" class="panel">
  {@render children(value)}
</div>

<style>
  .tablist {
    display: flex;
    gap: var(--sp-1);
    border-bottom: 1px solid var(--border);
  }
  button {
    border: 0;
    background: none;
    padding: var(--sp-2) var(--sp-3);
    margin-bottom: -1px;
    border-bottom: 2px solid transparent;
    font-weight: 560;
    font-size: var(--fs-sm);
    color: var(--muted);
    cursor: pointer;
  }
  button[aria-selected="true"] {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
  .panel {
    padding-top: var(--sp-4);
  }
</style>
