<script lang="ts">
  import { uid } from "../ids.ts";
  let {
    label,
    value = $bindable(),
    options,
    hint,
    hideLabel = false,
    id = uid("s"),
    disabled = false,
    onchange,
  }: {
    label: string;
    value?: string | undefined;
    options: { value: string; label: string; disabled?: boolean }[];
    hint?: string;
    hideLabel?: boolean;
    id?: string;
    disabled?: boolean;
    onchange?: (v: string) => void;
  } = $props();
</script>

<div class="field">
  <label for={id} class:sr-only={hideLabel}>{label}</label>
  <select {id} bind:value {disabled} aria-describedby={hint ? `${id}-hint` : undefined} onchange={() => onchange?.(value ?? "")}>
    {#each options as o (o.value)}<option value={o.value} disabled={o.disabled}>{o.label}</option>{/each}
  </select>
  {#if hint}<p class="hint" id="{id}-hint">{hint}</p>{/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  label {
    font-size: var(--fs-sm);
    font-weight: 560;
  }
  select {
    min-height: var(--control-h);
    padding: 0 var(--sp-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    font-size: var(--fs-md);
  }
  .hint {
    font-size: var(--fs-xs);
    color: var(--muted);
  }
</style>
