<script lang="ts">
  import { dismissToast, pauseToasts, resumeToasts, toasts } from "../toast.svelte.ts";
  import { uiText } from "../text.svelte.ts";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
</script>

<!-- Two live regions so errors interrupt and the rest waits politely. -->
<div class="toaster" role="status" aria-live="polite">
  {#each toasts.filter((t) => t.kind !== "error") as t (t.id)}
    {@render item(t)}
  {/each}
</div>
<div class="toaster err-region" role="alert" aria-live="assertive">
  {#each toasts.filter((t) => t.kind === "error") as t (t.id)}
    {@render item(t)}
  {/each}
</div>

{#snippet item(t: (typeof toasts)[number])}
  <div
    class="toast {t.kind}"
    role="presentation"
    onmouseenter={pauseToasts}
    onmouseleave={resumeToasts}
    onfocusin={pauseToasts}
    onfocusout={resumeToasts}
  >
    <Icon name={t.kind === "error" ? "warning" : t.kind === "success" ? "check-circle" : "info"} size={18} />
    <span class="msg">{t.message}</span>
    {#if t.action}
      <button
        class="act"
        type="button"
        onclick={() => {
          dismissToast(t.id);
          void t.action?.run();
        }}
      >
        {t.action.label}
      </button>
    {/if}
    <IconButton icon="x" size="sm" label={uiText.dismiss} onclick={() => dismissToast(t.id)} />
  </div>
{/snippet}

<style>
  .toaster {
    position: fixed;
    left: 50%;
    bottom: calc(var(--sp-4) + var(--safe-bottom) + var(--toast-offset, 0px));
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    z-index: 900;
    width: min(28rem, calc(100vw - 2rem));
    pointer-events: none;
  }
  .err-region {
    bottom: calc(var(--sp-4) + var(--safe-bottom) + var(--toast-offset, 0px) + 4rem);
  }
  .toast {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-2) var(--sp-2) var(--sp-2) var(--sp-3);
    border-radius: var(--radius);
    background: var(--text);
    color: var(--bg);
    box-shadow: var(--shadow-lg);
    font-size: var(--fs-sm);
    animation: up var(--dur) var(--ease);
  }
  .toast :global(.ib) {
    color: inherit;
  }
  .toast.error {
    background: var(--danger);
    color: var(--on-danger);
  }
  .msg {
    flex: 1;
  }
  .act {
    border: 0;
    background: transparent;
    color: inherit;
    font-weight: 700;
    text-decoration: underline;
    cursor: pointer;
    padding: var(--sp-1) var(--sp-2);
  }
  @keyframes up {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
</style>
