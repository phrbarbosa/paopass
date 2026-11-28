<script lang="ts">
  import { uid } from "../ids.ts";
  let {
    label,
    checked = $bindable(),
    hint,
    disabled = false,
    id = uid("c"),
  }: { label: string; checked?: boolean | undefined; hint?: string; disabled?: boolean; id?: string } = $props();
</script>

<div class="cb">
  <input type="checkbox" {id} bind:checked {disabled} aria-describedby={hint ? `${id}-hint` : undefined} />
  <label for={id}>
    <span>{label}</span>
    {#if hint}<span class="hint" id="{id}-hint">{hint}</span>{/if}
  </label>
</div>

<style>
  .cb {
    display: flex;
    gap: var(--sp-3);
    align-items: flex-start;
  }
  input {
    width: 1.15rem;
    height: 1.15rem;
    margin: 0.15rem 0 0;
    flex: none;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--fs-sm);
    cursor: pointer;
  }
  .hint {
    color: var(--muted);
    font-size: var(--fs-xs);
  }
</style>
