<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import type { IconName } from "../icons.ts";
  import Icon from "./Icon.svelte";

  let {
    icon,
    label,
    size = "md",
    variant = "ghost",
    pressed,
    class: cls = "",
    ...rest
  }: HTMLButtonAttributes & {
    icon: IconName;
    label: string;
    size?: "sm" | "md";
    variant?: "ghost" | "secondary";
    pressed?: boolean;
  } = $props();
</script>

<button type="button" class="ib {size} {variant} {cls}" aria-label={label} title={label} aria-pressed={pressed} {...rest}>
  <Icon name={icon} size={size === "sm" ? 16 : 18} />
</button>

<style>
  .ib {
    display: inline-grid;
    place-items: center;
    width: var(--control-h);
    height: var(--control-h);
    border-radius: var(--radius);
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    flex: none;
    transition:
      background var(--dur) var(--ease),
      color var(--dur) var(--ease);
    -webkit-tap-highlight-color: transparent;
  }
  .sm {
    width: 2rem;
    height: 2rem;
    border-radius: var(--radius-sm);
  }
  .ib:hover:not(:disabled),
  .ib[aria-pressed="true"] {
    background: var(--surface-2);
    color: var(--text);
  }
  .secondary {
    border-color: var(--border-strong);
    background: var(--surface);
  }
  .ib:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
