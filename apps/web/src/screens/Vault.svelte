<script lang="ts">
  import { ApiError, type DecryptedItem, type ItemPayload } from "@paopass/core";
  import ItemView from "../components/ItemView.svelte";
  import ItemEdit from "../components/ItemEdit.svelte";
  import Generator from "../components/Generator.svelte";
  import Import from "./Import.svelte";
  import Health from "./Health.svelte";
  import Settings from "./Settings.svelte";
  import Aliases from "./Aliases.svelte";
  import Share from "./Share.svelte";
  import Send from "./Send.svelte";
  import { app, lockNow, toast } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";
  import { TYPE_ICON, blank, subtitle } from "../lib/types.ts";

  type View = "items" | "generator" | "import" | "health" | "aliases" | "settings" | "share" | "send";
  type Filter = { kind: "all" } | { kind: "favorites" } | { kind: "trash" } | { kind: "vault"; id: string };

  let view = $state<View>("items");
  let filter = $state<Filter>({ kind: "all" });
  let query = $state("");
  let selectedId = $state<string | null>(null);
  let editing = $state<null | { isNew: boolean; payload: ItemPayload; vaultId: string }>(null);
  let navOpen = $state(false);
  let shareVaultId = $state("");

  const s = $derived(app.session!);
  const vaults = $derived.by(() => {
    void app.rev;
    return s?.vaults() ?? [];
  });
  const list = $derived.by((): DecryptedItem[] => {
    void app.rev;
    if (!s) return [];
    const f = filter;
    const base = s.search(query, { trashed: f.kind === "trash", vaultId: f.kind === "vault" ? f.id : undefined });
    return f.kind === "favorites" ? base.filter((i) => i.payload.favorite) : base;
  });
  const selected = $derived.by(() => {
    void app.rev;
    return selectedId ? (s?.item(selectedId) ?? null) : null;
  });
  const writableVaults = $derived(vaults.map((v) => ({ id: v.id, name: v.name, writable: v.role !== "read" })));
  const roleOf = (vaultId: string) => vaults.find((v) => v.id === vaultId)?.role;

  function go(v: View, f?: Filter) {
    view = v;
    if (f) filter = f;
    editing = null;
    navOpen = false;
    if (v !== "items") selectedId = null;
  }

  function newItem() {
    // Never fall back to an arbitrary vault: if the personal vault is unavailable, ask.
    const target = filter.kind === "vault" ? filter.id : s.personalVaultId;
    if (!target) {
      toast(t("Choose a vault in the sidebar first."));
      return;
    }
    editing = { isNew: true, payload: blank("login"), vaultId: target };
    selectedId = null;
    view = "items";
  }

  async function save(p: ItemPayload) {
    if (!editing) return;
    try {
      if (editing.isNew) {
        selectedId = await s.createItem(editing.vaultId, p);
      } else if (selected && editing.vaultId !== selected.vaultId) {
        selectedId = await s.moveItem(selectedId!, editing.vaultId, p);
      } else {
        await s.updateItem(selectedId!, p);
      }
      editing = null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        editing = null;
        toast(t("This item changed on another device. Your view was refreshed; please review and save again."));
        return;
      }
      throw e;
    }
  }

  async function act(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      toast(String((e as Error).message ?? e));
    }
  }

  function newVault() {
    const name = prompt(t("Vault name"));
    if (name?.trim())
      void act(async () => {
        const id = await s.createVault(name.trim());
        go("items", { kind: "vault", id });
      });
  }

  function onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      go("items");
      document.getElementById("search")?.focus();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
      e.preventDefault();
      void lockNow();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="shell" class:has-detail={!!(selected || editing)} class:nav-open={navOpen}>
  {#if app.offline}<div class="banner offline">{t("Offline — showing cached data")}</div>{/if}
  {#if s.warnings.length}<div class="banner warn" title={t("integrity.explain")}>
      ⚠ {t("Integrity warning")}: {t("integrity.explain")}
    </div>{/if}

  <nav class="side" aria-label="PaoPass">
    <div class="logo small"><img src="/icon.svg" alt="" /> PaoPass</div>
    <button class="primary" onclick={newItem}>+ {t("New item")}</button>
    <div class="group">
      <button class:active={view === "items" && filter.kind === "all"} onclick={() => go("items", { kind: "all" })}>
        {t("All items")}
      </button>
      <button class:active={view === "items" && filter.kind === "favorites"} onclick={() => go("items", { kind: "favorites" })}>
        ★ {t("Favorites")}
      </button>
    </div>
    <div class="group">
      <div class="label">{t("Vaults")}</div>
      {#each vaults as v (v.id)}
        <div class="vault-row">
          <button
            class:active={view === "items" && filter.kind === "vault" && filter.id === v.id}
            onclick={() => go("items", { kind: "vault", id: v.id })}
          >
            <span class="grow">{v.name}{v.memberCount > 1 ? " 👥" : ""}</span><span class="count">{v.itemCount}</span>
          </button>
          {#if v.kind === "shared"}
            <button
              class="share-btn"
              title={t("Share")}
              aria-label="{t('Share')} {v.name}"
              onclick={() => {
                shareVaultId = v.id;
                go("share");
              }}
            >
              ⋯
            </button>
          {/if}
        </div>
      {/each}
      <button class="ghost small" onclick={newVault}>+ {t("New vault")}</button>
    </div>
    <div class="group">
      <div class="label">{t("Tools")}</div>
      <button class:active={view === "generator"} onclick={() => go("generator")}>{t("Generator")}</button>
      <button class:active={view === "aliases"} onclick={() => go("aliases")}>{t("E-mail aliases")}</button>
      <button class:active={view === "send"} onclick={() => go("send")}>Send</button>
      <button class:active={view === "health"} onclick={() => go("health")}>{t("Password health")}</button>
      <button class:active={view === "import"} onclick={() => go("import")}>{t("Import")}</button>
      <button class:active={view === "items" && filter.kind === "trash"} onclick={() => go("items", { kind: "trash" })}>
        {t("Trash")}
      </button>
      <button class:active={view === "settings"} onclick={() => go("settings")}>{t("Settings")}</button>
    </div>
    <span class="spacer"></span>
    <button onclick={() => lockNow()}>🔒 {t("Lock")}</button>
  </nav>

  {#if view === "items"}
    <section class="list" aria-label={t("All items")}>
      <div class="list-head">
        <button class="ghost icon menu" onclick={() => (navOpen = !navOpen)} aria-label="Menu">☰</button>
        <input id="search" type="search" placeholder="{t('Search')} (Ctrl+K)" bind:value={query} autocomplete="off" />
      </div>
      <ul>
        {#each list as it (it.id)}
          <li>
            <button
              class:active={selectedId === it.id}
              onclick={() => {
                selectedId = it.id;
                editing = null;
              }}
            >
              <span class="ico">{TYPE_ICON[it.payload.type]}</span>
              <span class="txt">
                <span class="title">
                  {it.payload.title}{#if it.payload.favorite}
                    ★{/if}
                </span>
                <span class="sub muted small">{subtitle(it.payload)}</span>
              </span>
            </button>
          </li>
        {:else}
          <li class="empty muted">{query ? t("Nothing matches your search") : t("No items yet")}</li>
        {/each}
      </ul>
    </section>
    <section class="detail">
      {#if editing}
        <button class="ghost back" onclick={() => (editing = null)}>← {t("Back")}</button>
        <ItemEdit
          initial={editing.payload}
          isNew={editing.isNew}
          vaults={writableVaults}
          bind:vaultId={editing.vaultId}
          onsave={save}
          oncancel={() => (editing = null)}
        />
      {:else if selected}
        <button class="ghost back" onclick={() => (selectedId = null)}>← {t("Back")}</button>
        <ItemView
          item={selected}
          readonly={roleOf(selected.vaultId) === "read"}
          onedit={() => (editing = { isNew: false, payload: selected.payload, vaultId: selected.vaultId })}
          ontrash={() => act(() => s.trashItem(selected.id))}
          onrestore={() => act(() => s.restoreItem(selected.id))}
          ondelete={() => {
            if (confirm(t("Delete forever") + "?"))
              void act(async () => {
                await s.deleteItem(selected.id);
                selectedId = null;
              });
          }}
        />
      {:else}
        <div class="placeholder muted">{t("Select an item")}</div>
      {/if}
    </section>
  {:else}
    <section class="page">
      <button class="ghost icon menu" onclick={() => (navOpen = !navOpen)} aria-label="Menu">☰</button>
      {#if view === "generator"}
        <h1>{t("Generator")}</h1>
        <div class="card"><Generator /></div>
      {:else if view === "import"}
        <Import ondone={() => go("items", { kind: "all" })} />
      {:else if view === "send"}
        <Send />
      {:else if view === "share"}
        <Share vaultId={shareVaultId} />
      {:else if view === "aliases"}
        <Aliases />
      {:else if view === "health"}
        <Health
          onopen={(id) => {
            go("items", { kind: "all" });
            selectedId = id;
          }}
        />
      {:else}
        <Settings />
      {/if}
    </section>
  {/if}
</div>

<style>
  .shell {
    display: grid;
    grid-template-columns: 240px minmax(260px, 360px) 1fr;
    grid-template-rows: auto 1fr;
    height: 100%;
  }
  .banner {
    grid-column: 1 / -1;
  }
  .banner.warn {
    color: var(--warn);
  }
  .side {
    grid-row: 2;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1rem 0.75rem;
    border-right: 1px solid var(--line);
    background: var(--surface);
    overflow-y: auto;
  }
  .side .logo {
    margin: 0 0.25rem 0.25rem;
    font-size: 1.05rem;
  }
  .side .logo img {
    width: 26px;
    height: 26px;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .group .label {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin: 0.25rem 0.5rem;
  }
  .group button {
    border: none;
    background: none;
    justify-content: flex-start;
    padding: 0.45rem 0.6rem;
  }
  .group button.active {
    background: var(--accent-soft);
    color: var(--text);
    font-weight: 600;
  }
  .vault-row {
    display: flex;
  }
  .vault-row > button:first-child {
    flex: 1;
    min-width: 0;
  }
  .share-btn {
    padding: 0.3rem 0.5rem !important;
    color: var(--muted);
  }
  .grow {
    flex: 1;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .count {
    font-size: 0.75rem;
    color: var(--muted);
  }
  .list {
    grid-row: 2;
    border-right: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .list-head {
    padding: 0.75rem;
    border-bottom: 1px solid var(--line);
    display: flex;
    gap: 0.4rem;
  }
  .list ul {
    list-style: none;
    margin: 0;
    padding: 0.25rem;
    overflow-y: auto;
    flex: 1;
  }
  .list li button {
    width: 100%;
    border: none;
    background: none;
    text-align: left;
    padding: 0.55rem 0.6rem;
    border-radius: 8px;
  }
  .list li button.active {
    background: var(--accent-soft);
  }
  .ico {
    font-size: 1.2rem;
    width: 1.6rem;
    text-align: center;
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .title,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-weight: 500;
  }
  .empty {
    padding: 2rem 1rem;
    text-align: center;
  }
  .detail,
  .page {
    grid-row: 2;
    overflow-y: auto;
    padding: 1.5rem;
    min-width: 0;
  }
  .page {
    grid-column: 2 / -1;
    max-width: 900px;
  }
  .placeholder {
    height: 100%;
    display: grid;
    place-items: center;
  }
  .menu,
  .back {
    display: none;
  }

  @media (max-width: 900px) {
    .shell {
      grid-template-columns: 1fr;
    }
    .side {
      position: fixed;
      inset: 0 auto 0 0;
      width: min(280px, 85vw);
      z-index: 20;
      transform: translateX(-100%);
      transition: transform 0.2s;
      box-shadow: var(--shadow);
    }
    .nav-open .side {
      transform: none;
    }
    .list,
    .detail,
    .page {
      grid-column: 1;
    }
    .detail {
      display: none;
      padding: 1rem;
    }
    .has-detail .list {
      display: none;
    }
    .has-detail .detail {
      display: block;
    }
    .page {
      padding: 1rem;
    }
    .menu,
    .back {
      display: inline-flex;
    }
    .back {
      margin-bottom: 0.5rem;
    }
  }
</style>
