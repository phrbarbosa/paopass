<script lang="ts">
  import { confirmState, settleConfirm } from "../confirm.svelte.ts";
  import { uiText } from "../text.svelte.ts";
  import Button from "./Button.svelte";
  import Dialog from "./Dialog.svelte";
  import TextField from "./TextField.svelte";

  let value = $state("");
  const c = $derived(confirmState.current);
  let open = $state(false);
  $effect(() => {
    open = !!c;
    value = c?.input?.value ?? "";
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!c) return;
    if (c.input) {
      if (c.input.required !== false && !value.trim()) return;
      settleConfirm(value);
    } else settleConfirm(true);
  }
</script>

{#if c}
  <Dialog bind:open title={c.title} description={c.message} size="sm" onclose={() => settleConfirm(null)}>
    <form id="confirm-form" class="stack" onsubmit={submit}>
      {#if c.input}
        <TextField
          label={c.input.label}
          bind:value
          type={c.input.type ?? "text"}
          autocomplete={(c.input.autocomplete ?? "off") as never}
          required={c.input.required !== false}
        />
      {/if}
    </form>
    {#snippet actions()}
      <Button variant="ghost" onclick={() => settleConfirm(null)}>{c.cancelLabel ?? uiText.cancel}</Button>
      <Button variant={c.danger ? "danger" : "primary"} type="submit" form="confirm-form">{c.confirmLabel ?? uiText.confirm}</Button>
    {/snippet}
  </Dialog>
{/if}
