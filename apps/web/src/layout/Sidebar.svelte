<script lang="ts">
  import brand from "virtual:brand";
  import { promptValue } from "@paopass/ui";
  import Button from "@paopass/ui/components/Button.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import { app, lockNow } from "../lib/app.svelte.ts";
  import { run } from "../lib/errors.ts";
  import { t, vaultName } from "../lib/i18n.svelte.ts";
  import { link, navigate, route } from "../lib/router.svelte.ts";
  import { toolLinks } from "./nav.ts";
  import { authenticatorEntries } from "@paopass/core";

  let { onnavigate }: { onnavigate?: () => void } = $props();
  const s = $derived(app.session!);
  const vaults = $derived.by(() => {
    void app.rev;
    return s?.vaults() ?? [];
  });
  const counts = $derived.by(() => {
    void app.rev;
    const items = s?.items() ?? [];
    return {
      all: items.filter((i) => !i.trashed).length,
      fav: items.filter((i) => !i.trashed && i.payload.favorite).length,
      codes: authenticatorEntries(items).length,
      trash: items.filter((i) => i.trashed).length,
    };
  });
  const current = (prefix: string, exact = false) =>
    exact ? route.path === prefix : route.path === prefix || route.path.startsWith(prefix + "/");
  const host = location.host;

  async function newVault() {
    const name = await promptValue({
      title: t("New vault"),
      message: t("vault.newExplain"),
      input: { label: t("Vault name") },
      confirmLabel: t("Create vault"),
    });
    if (!name?.trim()) return;
    const id = await run(() => s.createVault(name.trim()), t("Vault created"));
    if (id) void navigate(`/vaults/${id}`);
  }
  function go(e: MouseEvent) {
    link(e);
    onnavigate?.();
  }
</script>

<nav class="side" aria-label={t("Main")}>
  <div class="brand">
    <img src="/brand/logo.svg" alt="" width="28" height="28" />
    <div class="grow">
      <div class="name truncate">{brand.name}</div>
      <div class="host truncate" title={t("Connected to {host}", { host })}>{host}</div>
    </div>
  </div>

  <Button variant="primary" icon="plus" full onclick={() => (navigate("/items?new=login"), onnavigate?.())}>{t("New item")}</Button>

  <ul class="group">
    <li>
      <a href="/items" onclick={go} aria-current={current("/items", true) ? "page" : undefined}>
        <Icon name="vault" /><span class="grow">{t("All items")}</span><span class="count">{counts.all}</span>
      </a>
    </li>
    <li>
      <a href="/favorites" onclick={go} aria-current={current("/favorites") ? "page" : undefined}>
        <Icon name="star" /><span class="grow">{t("Favorites")}</span><span class="count">{counts.fav}</span>
      </a>
    </li>
    <li>
      <a href="/authenticator" onclick={go} aria-current={current("/authenticator") ? "page" : undefined}>
        <Icon name="clock" /><span class="grow">{t("Authenticator")}</span><span class="count">{counts.codes}</span>
      </a>
    </li>
  </ul>

  <div class="group">
    <div class="label row-between">
      <span>{t("Vaults")}</span>
      <IconButton icon="plus" size="sm" label={t("New vault")} onclick={newVault} />
    </div>
    <ul>
      {#each vaults as v (v.id)}
        <li class="vault">
          <a href="/vaults/{v.id}" onclick={go} aria-current={current(`/vaults/${v.id}`, true) ? "page" : undefined}>
            <Icon name={v.memberCount > 1 ? "users" : v.kind === "personal" ? "user" : "folder"} />
            <span class="grow truncate">{vaultName(v)}</span>
            <span class="count">{v.itemCount}</span>
          </a>
          {#if v.kind === "shared"}
            <a
              class="share"
              href="/vaults/{v.id}/share"
              onclick={go}
              aria-label={t("Share {name}", { name: v.name })}
              title={t("Share {name}", { name: v.name })}
            >
              <Icon name="share" size={16} />
            </a>
          {/if}
        </li>
      {/each}
    </ul>
  </div>

  <div class="group">
    <div class="label">{t("Tools")}</div>
    <ul>
      {#each toolLinks() as l (l.href)}
        <li>
          <a href={l.href} onclick={go} aria-current={l.match.some((m) => current(m)) ? "page" : undefined}>
            <Icon name={l.icon} /><span class="grow">{l.label}</span>
          </a>
        </li>
      {/each}
    </ul>
  </div>

  <div class="foot">
    <ul class="group">
      <li>
        <a href="/trash" onclick={go} aria-current={current("/trash") ? "page" : undefined}>
          <Icon name="trash" /><span class="grow">{t("Trash")}</span>{#if counts.trash}<span class="count">{counts.trash}</span>{/if}
        </a>
      </li>
      <li>
        <a href="/settings" onclick={go} aria-current={current("/settings") ? "page" : undefined}>
          <Icon name="settings" /><span class="grow">{t("Settings")}</span>
        </a>
      </li>
    </ul>
    <Button variant="secondary" icon="lock" full onclick={() => lockNow("manual")}>{t("Lock")}</Button>
  </div>
</nav>

<style>
  .side {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: calc(var(--sp-4) + var(--safe-top)) var(--sp-3) calc(var(--sp-4) + var(--safe-bottom)) calc(var(--sp-3) + var(--safe-left));
    background: var(--surface);
    border-right: 1px solid var(--border);
    overflow-y: auto;
    height: 100%;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: 0 var(--sp-2);
    min-width: 0;
  }
  .name {
    font-weight: 700;
  }
  .host {
    font-size: var(--fs-xs);
    color: var(--muted);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .label {
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 650;
    color: var(--muted);
    padding: 0 var(--sp-2) var(--sp-1);
  }
  a {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-2);
    border-radius: var(--radius-sm);
    color: var(--text);
    text-decoration: none;
    font-size: var(--fs-sm);
    min-height: 2.25rem;
  }
  a:hover {
    background: var(--surface-2);
  }
  a[aria-current="page"] {
    background: var(--accent-soft);
    font-weight: 650;
  }
  a :global(.icon) {
    color: var(--muted);
  }
  a[aria-current="page"] :global(.icon) {
    color: var(--accent-text);
  }
  .vault {
    display: flex;
  }
  .vault > a:first-child {
    flex: 1;
    min-width: 0;
  }
  .share {
    flex: none;
    padding: var(--sp-2);
  }
  .count {
    font-size: var(--fs-xs);
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .foot {
    margin-top: auto;
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
</style>
