<script lang="ts">
  import { uid } from "../ids.ts";
  import type { Snippet } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";

  let {
    label,
    value = $bindable(),
    hint,
    error,
    id = uid("f"),
    mono = false,
    hideLabel = false,
    multiline = false,
    rows = 4,
    end,
    input = $bindable(),
    class: cls = "",
    ...rest
  }: HTMLInputAttributes & {
    label: string;
    value?: string | undefined;
    hint?: string;
    error?: string;
    mono?: boolean;
    hideLabel?: boolean;
    multiline?: boolean;
    rows?: number;
    end?: Snippet;
    input?: HTMLInputElement | HTMLTextAreaElement;
  } = $props();
  const describedBy = $derived([hint ? `${id}-hint` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined);
</script>

<div class="field {cls}">
  <label for={id} class:sr-only={hideLabel}>{label}</label>
  <div class="control" class:invalid={!!error}>
    {#if multiline}
      <textarea
        {id}
        bind:value
        bind:this={input}
        {rows}
        class:mono
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy}
        placeholder={rest.placeholder}
        required={rest.required}
        readonly={rest.readonly}
        maxlength={rest.maxlength}
        spellcheck={rest.spellcheck}
        autocomplete={rest.autocomplete as never}></textarea>
    {:else}
      <input
        {id}
        bind:value
        bind:this={input}
        class:mono
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy}
        {...rest}
      />
    {/if}
    {#if end}<div class="end">{@render end()}</div>{/if}
  </div>
  {#if error}<p class="err" id="{id}-err" role="alert">{error}</p>{:else if hint}<p class="hint" id="{id}-hint">{hint}</p>{/if}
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
    color: var(--text);
  }
  .control {
    display: flex;
    align-items: stretch;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    transition:
      border-color var(--dur) var(--ease),
      box-shadow var(--dur) var(--ease);
  }
  .control:focus-within {
    border-color: var(--focus);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .control.invalid {
    border-color: var(--danger);
  }
  input,
  textarea {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    padding: 0 var(--sp-3);
    min-height: var(--control-h);
    font-size: var(--fs-md);
    outline: none;
  }
  textarea {
    padding: var(--sp-2) var(--sp-3);
    resize: vertical;
    line-height: 1.5;
  }
  input:read-only {
    color: var(--muted);
  }
  .end {
    display: flex;
    align-items: center;
    padding-right: 2px;
  }
  .hint {
    font-size: var(--fs-xs);
    color: var(--muted);
  }
  .err {
    font-size: var(--fs-xs);
    color: var(--danger);
  }
</style>
