<script lang="ts">
  import type { IconName } from "../icons.ts";
  import type { MenuItem } from "../menu.ts";
  import { uiText } from "../text.svelte.ts";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  let { items, label = uiText.more, icon = "more" }: { items: MenuItem[]; label?: string; icon?: IconName } = $props();
  let open = $state(false);
  let root: HTMLDivElement;

  function focusItem(i: number) {
    const els = root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
    els[(i + els.length) % els.length]?.focus();
  }
  function onKey(e: KeyboardEvent) {
    if (!open) return;
    const els = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      open = false;
      root.querySelector<HTMLButtonElement>(".ib")?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(i + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusItem(i - 1);
    }
  }
  $effect(() => {
    if (!open) return;
    queueMicrotask(() => focusItem(0));
    const away = (e: PointerEvent) => {
      if (!root.contains(e.target as Node)) open = false;
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  });
</script>

<div class="menu" bind:this={root} onkeydown={onKey} role="presentation">
  <IconButton {icon} {label} aria-haspopup="menu" aria-expanded={open} onclick={() => (open = !open)} />
  {#if open}
    <div class="pop" role="menu" aria-label={label}>
      {#each items as it (it.label)}
        <button
          type="button"
          role="menuitem"
          class:danger={it.danger}
          disabled={it.disabled}
          onclick={() => {
            open = false;
            it.onselect();
          }}
        >
          {#if it.icon}<Icon name={it.icon} size={16} />{/if}{it.label}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .menu {
    position: relative;
  }
  .pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 50;
    min-width: 12rem;
    padding: var(--sp-1);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
  }
  button {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    border: 0;
    background: none;
    text-align: left;
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--radius-sm);
    font-size: var(--fs-sm);
    cursor: pointer;
  }
  button:hover:not(:disabled),
  button:focus-visible {
    background: var(--surface-2);
  }
  button:disabled {
    opacity: 0.5;
  }
  .danger {
    color: var(--danger);
  }
</style>
