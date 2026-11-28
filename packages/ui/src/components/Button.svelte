<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import type { IconName } from "../icons.ts";
  import Icon from "./Icon.svelte";
  import Spinner from "./Spinner.svelte";

  type Variant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";
  let {
    variant = "secondary",
    size = "md",
    icon,
    iconRight,
    loading = false,
    full = false,
    href,
    type = "button",
    disabled,
    children,
    class: cls = "",
    ...rest
  }: HTMLButtonAttributes & {
    variant?: Variant;
    size?: "sm" | "md" | "lg";
    icon?: IconName;
    iconRight?: IconName;
    loading?: boolean;
    full?: boolean;
    href?: string;
    children?: Snippet;
  } = $props();
  const iconSize = $derived(size === "sm" ? 16 : 18);
</script>

{#if href}
  <a class="btn {variant} {size} {cls}" class:full {href} {...rest as Record<string, unknown>}>
    {#if icon}<Icon name={icon} size={iconSize} />{/if}
    {@render children?.()}
    {#if iconRight}<Icon name={iconRight} size={iconSize} />{/if}
  </a>
{:else}
  <button class="btn {variant} {size} {cls}" class:full {type} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
    {#if loading}<Spinner size={iconSize} />{:else if icon}<Icon name={icon} size={iconSize} />{/if}
    {@render children?.()}
    {#if iconRight}<Icon name={iconRight} size={iconSize} />{/if}
  </button>
{/if}

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--sp-2);
    min-height: var(--control-h);
    padding: 0 var(--sp-4);
    border-radius: var(--radius);
    border: 1px solid transparent;
    font-weight: 560;
    font-size: var(--fs-sm);
    line-height: 1;
    text-decoration: none;
    cursor: pointer;
    white-space: nowrap;
    transition:
      background var(--dur) var(--ease),
      border-color var(--dur) var(--ease),
      color var(--dur) var(--ease);
    -webkit-tap-highlight-color: transparent;
  }
  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .sm {
    min-height: 2rem;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }
  .lg {
    min-height: 3rem;
    padding: 0 var(--sp-5);
    font-size: var(--fs-md);
  }
  .full {
    width: 100%;
  }
  .primary {
    background: var(--accent);
    color: var(--on-accent);
  }
  .primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }
  .secondary {
    background: var(--surface);
    border-color: var(--border-strong);
    color: var(--text);
  }
  .secondary:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .ghost {
    background: transparent;
    color: var(--text);
  }
  .ghost:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .danger {
    background: var(--danger);
    color: var(--on-danger);
  }
  .danger:hover:not(:disabled) {
    filter: brightness(0.94);
  }
  .danger-ghost {
    background: transparent;
    color: var(--danger);
  }
  .danger-ghost:hover:not(:disabled) {
    background: var(--danger-soft);
  }
</style>
