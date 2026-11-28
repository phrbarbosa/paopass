<script lang="ts">
  import type { Snippet } from "svelte";
  import type { IconName } from "../icons.ts";
  import { uid } from "../ids.ts";
  import Icon from "./Icon.svelte";

  let {
    title,
    description,
    icon,
    tone = "default",
    actions,
    children,
  }: {
    title?: string;
    description?: string;
    icon?: IconName;
    tone?: "default" | "danger";
    actions?: Snippet;
    children?: Snippet;
  } = $props();
  const id = uid("sec");
</script>

<section class="card {tone}" aria-labelledby={title ? id : undefined}>
  {#if title}
    <header>
      {#if icon}<span class="ico"><Icon name={icon} size={18} /></span>{/if}
      <div class="grow">
        <h2 {id}>{title}</h2>
        {#if description}<p class="desc">{description}</p>{/if}
      </div>
      {#if actions}<div class="row">{@render actions()}</div>{/if}
    </header>
  {/if}
  {@render children?.()}
</section>

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--sp-5);
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .card.danger {
    border-color: color-mix(in oklab, var(--danger) 45%, var(--border));
  }
  header {
    display: flex;
    gap: var(--sp-3);
    align-items: flex-start;
  }
  .ico {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    border-radius: var(--radius);
    background: var(--accent-soft);
    color: var(--accent-text);
    flex: none;
  }
  .danger .ico {
    background: var(--danger-soft);
    color: var(--danger);
  }
  h2 {
    font-size: var(--fs-md);
    font-weight: 650;
  }
  .desc {
    color: var(--muted);
    font-size: var(--fs-sm);
    margin-top: 2px;
  }
  @media (max-width: 640px) {
    .card {
      padding: var(--sp-4);
      border-radius: var(--radius);
    }
  }
</style>
