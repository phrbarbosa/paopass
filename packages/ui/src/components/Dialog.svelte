<script lang="ts">
  import type { Snippet } from "svelte";
  import { uid } from "../ids.ts";
  import { uiText } from "../text.svelte.ts";
  import IconButton from "./IconButton.svelte";

  let {
    open = $bindable(false),
    title,
    description,
    size = "md",
    children,
    actions,
    onclose,
    dismissible = true,
  }: {
    open?: boolean;
    title: string;
    description?: string;
    size?: "sm" | "md" | "lg";
    children?: Snippet;
    actions?: Snippet;
    onclose?: () => void;
    dismissible?: boolean;
  } = $props();
  let dlg: HTMLDialogElement;
  let opener: Element | null = null;
  const id = uid("dlg");

  $effect(() => {
    if (open && !dlg.open) {
      opener = document.activeElement;
      dlg.showModal();
      // Focus the first field, else the first button that is not the close button.
      const target =
        dlg.querySelector<HTMLElement>("[autofocus], input:not([type=hidden]), select, textarea") ??
        dlg.querySelector<HTMLElement>(".actions button");
      target?.focus();
    } else if (!open && dlg.open) {
      dlg.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    }
  });

  function close() {
    open = false;
    onclose?.();
    if (opener instanceof HTMLElement) opener.focus();
  }
</script>

<dialog
  bind:this={dlg}
  class={size}
  aria-labelledby="{id}-t"
  aria-describedby={description ? `${id}-d` : undefined}
  oncancel={(e) => {
    e.preventDefault();
    if (dismissible) close();
  }}
  onclick={(e) => {
    if (dismissible && e.target === dlg) close();
  }}
>
  <div class="inner">
    <header>
      <h2 id="{id}-t">{title}</h2>
      {#if dismissible}<IconButton icon="x" size="sm" label={uiText.close} onclick={close} />{/if}
    </header>
    {#if description}<p class="desc" id="{id}-d">{description}</p>{/if}
    {#if children}<div class="body">{@render children()}</div>{/if}
    {#if actions}<div class="actions">{@render actions()}</div>{/if}
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 0;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-lg);
    width: min(32rem, calc(100vw - 2rem));
    max-height: calc(100dvh - 2rem);
  }
  dialog.sm {
    width: min(24rem, calc(100vw - 2rem));
  }
  dialog.lg {
    width: min(44rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--overlay);
  }
  dialog[open] {
    animation: pop var(--dur) var(--ease);
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.98);
    }
  }
  .inner {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-5);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
  }
  h2 {
    font-size: var(--fs-lg);
  }
  .desc {
    color: var(--muted);
    font-size: var(--fs-sm);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
    flex-wrap: wrap;
    margin-top: var(--sp-2);
  }
</style>
