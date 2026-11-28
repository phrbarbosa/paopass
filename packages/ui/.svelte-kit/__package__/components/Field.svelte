<script lang="ts">
  // Read-only field row for item details: label, value (optionally masked), copy and extra actions.
  import type { Snippet } from "svelte";
  import { uiText } from "../text.svelte.ts";
  import IconButton from "./IconButton.svelte";

  let {
    label,
    value,
    secret = false,
    mono = false,
    href,
    oncopy,
    children,
    display,
  }: {
    label: string;
    value: string;
    secret?: boolean;
    mono?: boolean;
    href?: string;
    oncopy?: (v: string) => void;
    children?: Snippet;
    display?: Snippet;
  } = $props();
  let shown = $state(false);
</script>

<div class="field">
  <dt>{label}</dt>
  <dd>
    <span class="val" class:mono={mono || (secret && shown)}>
      {#if display}{@render display()}{:else if secret && !shown}<span class="dots" aria-label="{label}: ••••••••">
          ••••••••••
        </span>{:else if href}<a {href} target="_blank" rel="noopener noreferrer">{value}</a>{:else}{value}{/if}
    </span>
    <span class="acts">
      {@render children?.()}
      {#if secret}
        <IconButton
          size="sm"
          icon={shown ? "eye-off" : "eye"}
          label="{shown ? uiText.hide : uiText.show} {label}"
          pressed={shown}
          onclick={() => (shown = !shown)}
        />
      {/if}
      {#if oncopy}<IconButton size="sm" icon="copy" label="{uiText.copy} {label}" onclick={() => oncopy(value)} />{/if}
    </span>
  </dd>
</div>

<style>
  .field {
    display: grid;
    grid-template-columns: 9rem 1fr;
    gap: var(--sp-3);
    align-items: center;
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--border);
    min-height: 3rem;
  }
  .field:last-child {
    border-bottom: 0;
  }
  dt {
    color: var(--muted);
    font-size: var(--fs-sm);
  }
  dd {
    margin: 0;
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
  }
  .val {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .dots {
    letter-spacing: 0.15em;
  }
  .acts {
    display: flex;
    gap: 2px;
    flex: none;
  }
  @media (max-width: 640px) {
    .field {
      grid-template-columns: 1fr;
      gap: 2px;
    }
  }
</style>
