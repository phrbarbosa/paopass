<script lang="ts">
  import type { DecryptedItem } from "@paopass/core";
  import { parseTotp, totp } from "@paopass/core";
  import Avatar from "@paopass/ui/components/Avatar.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import { copy } from "../../lib/clipboard.ts";
  import { t } from "../../lib/i18n.svelte.ts";
  import { TYPE_ICON, subtitle, typeLabel } from "../../lib/items.ts";
  import { href, link } from "../../lib/router.svelte.ts";

  let {
    items,
    selectedId,
    base,
    selecting = false,
    checked = [],
    ontoggle,
  }: {
    items: DecryptedItem[];
    selectedId: string | null;
    base: string;
    /** Selection mode: rows become checkboxes (bulk actions in Items.svelte). */
    selecting?: boolean;
    checked?: string[];
    ontoggle?: (id: string) => void;
  } = $props();
  let ul: HTMLUListElement;

  // Render in pages so very large vaults stay fast.
  let limit = $state(200);
  const shown = $derived(items.slice(0, limit));

  function onKey(e: KeyboardEvent) {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !ul.contains(document.activeElement)) return;
    const links = [...ul.querySelectorAll<HTMLAnchorElement>("a.item")];
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    const next = links[Math.max(0, Math.min(links.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus();
      next.scrollIntoView({ block: "nearest" });
    }
  }

  async function copyTotp(uri: string) {
    try {
      await copy((await totp(parseTotp(uri))).code, t("One-time code"));
    } catch {
      /* invalid setup: the detail view explains it */
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<ul class="items" bind:this={ul} aria-label={t("Items")}>
  {#each shown as it (it.id)}
    {@const p = it.payload}
    {#snippet row()}
      <Avatar text={p.title || "?"} icon={p.type === "login" ? undefined : TYPE_ICON[p.type]} />
      <span class="txt">
        <span class="title truncate">
          {p.title || t("Untitled")}{#if p.favorite}<Icon name="star" size={13} label={t("Favorite")} class="fav" />{/if}
        </span>
        <span class="sub truncate">{subtitle(p) || typeLabel(p.type)}</span>
      </span>
    {/snippet}
    <li class:current={!selecting && it.id === selectedId} class:checked={selecting && checked.includes(it.id)}>
      {#if selecting}
        <label class="item pick">
          <input type="checkbox" checked={checked.includes(it.id)} onchange={() => ontoggle?.(it.id)} />
          {@render row()}
        </label>
      {:else}
        <a class="item" href={href(base, { id: it.id })} onclick={link} aria-current={it.id === selectedId ? "true" : undefined}>
          {@render row()}
        </a>
      {/if}
      {#if !selecting && p.type === "login" && !it.trashed}
        <span class="quick">
          {#if p.username || p.email}<IconButton
              size="sm"
              icon="user"
              label={t("Copy username of {title}", { title: p.title })}
              onclick={() => copy(p.username || p.email || "", t("Username"), { secret: false })}
            />{/if}
          {#if p.password}<IconButton
              size="sm"
              icon="key"
              label={t("Copy password of {title}", { title: p.title })}
              onclick={() => copy(p.password ?? "", t("Password"))}
            />{/if}
          {#if p.totp}<IconButton
              size="sm"
              icon="clock"
              label={t("Copy one-time code of {title}", { title: p.title })}
              onclick={() => copyTotp(p.totp ?? "")}
            />{/if}
        </span>
      {/if}
    </li>
  {/each}
</ul>
{#if items.length > limit}
  <div class="more">
    <button type="button" onclick={() => (limit += 500)}>{t("Show more ({n} left)", { n: items.length - limit })}</button>
  </div>
{/if}

<style>
  .items {
    list-style: none;
    margin: 0;
    padding: var(--sp-2);
    overflow-y: auto;
    flex: 1;
    min-height: 0;
  }
  li {
    position: relative;
    border-radius: var(--radius);
  }
  li:hover,
  li:focus-within {
    background: var(--surface-2);
  }
  li.current,
  li.checked {
    background: var(--accent-soft);
  }
  .pick {
    cursor: pointer;
  }
  .pick input {
    width: 1.1rem;
    height: 1.1rem;
    accent-color: var(--accent);
    flex: none;
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    padding: var(--sp-2) var(--sp-3);
    color: var(--text);
    text-decoration: none;
    border-radius: var(--radius);
    min-height: 3.25rem;
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .title {
    font-weight: 560;
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .title :global(.fav) {
    color: var(--warn);
    fill: currentColor;
  }
  .sub {
    font-size: var(--fs-sm);
    color: var(--muted);
  }
  .quick {
    position: absolute;
    right: var(--sp-2);
    top: 50%;
    transform: translateY(-50%);
    display: none;
    gap: 2px;
    background: inherit;
    border-radius: var(--radius-sm);
  }
  li:hover .quick,
  li:focus-within .quick {
    display: flex;
  }
  @media (hover: none) {
    .quick {
      display: none !important;
    }
  }
  .more {
    padding: var(--sp-3);
    text-align: center;
  }
  .more button {
    border: 0;
    background: none;
    color: var(--accent-text);
    cursor: pointer;
    text-decoration: underline;
  }
</style>
