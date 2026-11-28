<script lang="ts">
  import { uid } from "../ids.ts";
  let {
    label,
    checked = $bindable(),
    hint,
    disabled = false,
    onchange,
    id = uid("sw"),
  }: {
    label: string;
    checked?: boolean | undefined;
    hint?: string;
    disabled?: boolean;
    onchange?: (v: boolean) => void;
    id?: string;
  } = $props();
</script>

<div class="sw">
  <div class="txt">
    <span id="{id}-l">{label}</span>
    {#if hint}<span class="hint" id="{id}-h">{hint}</span>{/if}
  </div>
  <button
    type="button"
    role="switch"
    aria-checked={!!checked}
    aria-labelledby="{id}-l"
    aria-describedby={hint ? `${id}-h` : undefined}
    {disabled}
    onclick={() => {
      checked = !checked;
      onchange?.(checked);
    }}
  >
    <span class="knob"></span>
  </button>
</div>

<style>
  .sw {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-4);
  }
  .txt {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--fs-sm);
  }
  .hint {
    color: var(--muted);
    font-size: var(--fs-xs);
  }
  button {
    width: 2.75rem;
    height: 1.6rem;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--surface-2);
    padding: 2px;
    cursor: pointer;
    flex: none;
    transition: background var(--dur) var(--ease);
  }
  button[aria-checked="true"] {
    background: var(--accent);
    border-color: var(--accent);
  }
  .knob {
    display: block;
    width: 1.2rem;
    height: 1.2rem;
    border-radius: 50%;
    background: var(--surface);
    box-shadow: var(--shadow);
    transition: transform var(--dur) var(--ease);
  }
  button[aria-checked="true"] .knob {
    transform: translateX(1.1rem);
    background: var(--on-accent);
  }
</style>
