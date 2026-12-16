<script lang="ts">
  import { ApiError, type DecryptedItem, type ItemPayload, type ItemType } from "@paopass/core";
  import { showToast, confirmAction } from "@paopass/ui";
  import Button from "@paopass/ui/components/Button.svelte";
  import EmptyState from "@paopass/ui/components/EmptyState.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import Kbd from "@paopass/ui/components/Kbd.svelte";
  import Dialog from "@paopass/ui/components/Dialog.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import { app, lockNow } from "../../lib/app.svelte.ts";
  import { attempt, run } from "../../lib/errors.ts";
  import { t, tn, vaultName } from "../../lib/i18n.svelte.ts";
  import { CREATABLE, blank, typeLabel } from "../../lib/items.ts";
  import { href, navigate, route } from "../../lib/router.svelte.ts";
  import { getPref, setPref } from "../../lib/storage.ts";
  import VerifyOwner from "../../components/VerifyOwner.svelte";
  import ItemDetail from "./ItemDetail.svelte";
  import ItemEditor from "./ItemEditor.svelte";
  import ItemList from "./ItemList.svelte";

  type Filter = { kind: "all" | "favorites" | "trash" } | { kind: "vault"; id: string };
  let { filter }: { filter: Filter } = $props();

  const s = $derived(app.session!);
  let query = $state("");
  let typeFilter = $state<ItemType | "">("");
  let sort = $state<"name" | "updated" | "created">((getPref("sort") as "name" | "updated" | "created") ?? "name");
  let searchEl = $state<HTMLInputElement>();
  let shortcuts = $state(false);

  const base = $derived(route.path);
  const selectedId = $derived(route.query.get("id"));
  const editing = $derived(route.query.get("edit") === "1");
  const newType = $derived(route.query.get("new") as ItemType | null);

  const vaults = $derived.by(() => {
    void app.rev;
    return s.vaults();
  });
  const vault = $derived(filter.kind === "vault" ? vaults.find((v) => v.id === filter.id) : undefined);
  const title = $derived(
    filter.kind === "all"
      ? t("All items")
      : filter.kind === "favorites"
        ? t("Favorites")
        : filter.kind === "trash"
          ? t("Trash")
          : vault
            ? vaultName(vault)
            : t("Vault"),
  );

  const list = $derived.by((): DecryptedItem[] => {
    void app.rev;
    const f = filter;
    let items = s.search(query, { trashed: f.kind === "trash", vaultId: f.kind === "vault" ? f.id : undefined });
    if (f.kind === "favorites") items = items.filter((i) => i.payload.favorite);
    if (typeFilter) items = items.filter((i) => i.payload.type === typeFilter);
    if (!query) {
      const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
      items = [...items].sort((a, b) =>
        sort === "updated"
          ? (b.payload.updatedAt ?? 0) - (a.payload.updatedAt ?? 0)
          : sort === "created"
            ? (b.payload.createdAt ?? 0) - (a.payload.createdAt ?? 0)
            : collator.compare(a.payload.title, b.payload.title),
      );
    }
    return items;
  });
  const selected = $derived.by(() => {
    void app.rev;
    return selectedId ? (s.item(selectedId) ?? null) : null;
  });
  const roleOf = (vaultId: string) => vaults.find((v) => v.id === vaultId)?.role;
  // A shared vault whose owner isn't verified on this device is read-only until they compare numbers.
  const unverified = (vaultId: string) => vaults.find((v) => v.id === vaultId)?.verified === false;
  const canWrite = (vaultId: string) => roleOf(vaultId) !== "read" && !unverified(vaultId);
  const writable = $derived(vaults.filter((v) => v.role !== "read" && v.verified).map((v) => ({ id: v.id, name: vaultName(v) })));
  const showDetail = $derived(!!(selected || newType));

  // New items go to the vault being viewed, else Personal. Never guess another vault.
  const targetVault = $derived(filter.kind === "vault" && canWrite(filter.id) ? filter.id : s.personalVaultId);

  async function save(p: ItemPayload, vaultId: string): Promise<void> {
    const at = base;
    // If the person navigated elsewhere while saving, don't pull them back.
    const show = (id: string | undefined) =>
      route.path === at ? navigate(href(at, { id }), { replace: true, force: true }) : Promise.resolve();
    try {
      if (newType) {
        const id = await s.createItem(vaultId, p);
        showToast(t("Saved"), { kind: "success" });
        await show(id);
      } else if (selected && vaultId !== selected.vaultId) {
        const id = await s.moveItem(selected.id, vaultId, p);
        showToast(t("Saved and moved"), { kind: "success" });
        await show(id);
      } else if (selected) {
        await s.updateItem(selected.id, p);
        showToast(t("Saved"), { kind: "success" });
        await show(selected.id);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        showToast(t("This item changed on another device. Review the latest version and save again."), { kind: "error" });
        await show(selected?.id);
        return;
      }
      throw e;
    }
  }

  async function trash(it: DecryptedItem) {
    if (!(await attempt(() => s.trashItem(it.id)))) return;
    await navigate(base, { replace: true });
    showToast(t("“{title}” moved to Trash", { title: it.payload.title }), {
      action: { label: t("Undo"), run: () => void run(() => s.restoreItem(it.id)) },
    });
  }

  // ---- selection mode: tick several items, then move them to the Trash at once
  let selecting = $state(false);
  let checked = $state<string[]>([]);
  let bulkBusy = $state(false);
  // Only items still in the list count (a search change hides the rest; they stay unticked).
  const picked = $derived(list.filter((i) => checked.includes(i.id)));
  const pickable = $derived(list.filter((i) => canWrite(i.vaultId)));
  function startSelecting() {
    selecting = true;
    checked = [];
    if (selectedId) void navigate(base, { replace: true });
  }
  function stopSelecting() {
    selecting = false;
    checked = [];
  }
  function toggle(id: string) {
    checked = checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id];
  }
  const allPicked = $derived(pickable.length > 0 && pickable.every((i) => checked.includes(i.id)));
  function toggleAll() {
    checked = allPicked ? [] : pickable.map((i) => i.id);
  }
  async function trashPicked() {
    const items = picked.filter((i) => canWrite(i.vaultId));
    const readOnly = picked.length - items.length;
    if (!items.length) return;
    const ok = await confirmAction({
      title: tn(items.length, "Move {n} item to the Trash?", "Move {n} items to the Trash?"),
      message:
        t("You can restore them from the Trash for 30 days.") +
        (readOnly
          ? " " + tn(readOnly, "{n} item from a vault you can only view stays.", "{n} items from vaults you can only view stay.")
          : ""),
      confirmLabel: t("Move to Trash"),
      danger: true,
    });
    if (!ok) return;
    bulkBusy = true;
    const ids = items.map((i) => i.id);
    const r = await run(() => s.setTrashed(ids, true));
    bulkBusy = false;
    if (!r) return;
    stopSelecting();
    showToast(tn(r.done.length, "{n} item moved to Trash", "{n} items moved to Trash"), {
      kind: "success",
      action: { label: t("Undo"), run: () => void run(() => s.setTrashed(r.done, false)) },
    });
  }

  async function destroy(it: DecryptedItem) {
    const ok = await confirmAction({
      title: t("Delete “{title}” forever?", { title: it.payload.title }),
      message: t("This can't be undone. Attachments are deleted too."),
      confirmLabel: t("Delete forever"),
      danger: true,
    });
    if (!ok) return;
    if (await attempt(() => s.deleteItem(it.id), t("Deleted"))) await navigate(base, { replace: true });
  }

  async function emptyTrash() {
    const items = s.items().filter((i) => i.trashed);
    const ok = await confirmAction({
      title: t("Empty the Trash?"),
      message: tn(items.length, "{n} item will be deleted forever.", "{n} items will be deleted forever."),
      confirmLabel: t("Empty Trash"),
      danger: true,
    });
    if (!ok) return;
    let skipped = 0;
    const done = await run(async () => {
      for (const it of items) {
        if (roleOf(it.vaultId) === "read") skipped++;
        else await s.deleteItem(it.id);
      }
      return true;
    });
    if (done)
      showToast(
        skipped
          ? tn(
              skipped,
              "Trash emptied, except {n} item from a vault you can only view.",
              "Trash emptied, except {n} items from vaults you can only view.",
            )
          : t("Trash emptied"),
        {
          kind: "success",
        },
      );
  }

  function onKey(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]") !== null;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      searchEl?.focus();
      searchEl?.select();
    } else if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === "KeyL") {
      e.preventDefault();
      void lockNow("manual");
    } else if (!typing && e.key === "/") {
      e.preventDefault();
      searchEl?.focus();
    } else if (!typing && e.key === "?") {
      shortcuts = true;
    } else if (!typing && e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey && filter.kind !== "trash") {
      e.preventDefault();
      void navigate(href(base, { new: "login" }));
    } else if (e.key === "Escape" && showDetail && !editing && !newType && !document.querySelector("dialog[open]")) {
      void navigate(base);
    }
  }

  function setSort(v: string) {
    sort = v as typeof sort;
    setPref("sort", v);
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="split" class:detail-open={showDetail}>
  <section class="list-pane" aria-labelledby="list-title">
    <header class="list-head">
      <div class="row-between">
        <div class="grow">
          <h1 id="list-title" tabindex="-1" class="truncate">{title}</h1>
          <p class="muted xsmall">{tn(list.length, "{n} item", "{n} items")}</p>
        </div>
        {#if filter.kind === "trash"}
          {#if list.length}<Button size="sm" variant="danger-ghost" icon="trash" onclick={emptyTrash}>{t("Empty")}</Button>{/if}
        {:else if !selecting}
          {#if list.length}<Button size="sm" variant="ghost" icon="check" onclick={startSelecting}>{t("Select")}</Button>{/if}
          <Button size="sm" variant="primary" icon="plus" onclick={() => navigate(href(base, { new: "login" }))}>{t("New")}</Button>
        {/if}
      </div>
      {#if selecting}
        <div class="bulk" role="toolbar" aria-label={t("Selected items")} data-testid="bulk-bar">
          <label class="all">
            <input type="checkbox" checked={allPicked} onchange={toggleAll} disabled={!pickable.length} />
            {t("All ({n})", { n: pickable.length })}
          </label>
          <span class="grow muted small" role="status">{tn(picked.length, "{n} item selected", "{n} items selected")}</span>
          <Button size="sm" variant="danger" icon="trash" disabled={!picked.length} loading={bulkBusy} onclick={trashPicked}>
            {t("Move to Trash")}
          </Button>
          <Button size="sm" variant="ghost" onclick={stopSelecting}>{t("Cancel")}</Button>
        </div>
      {/if}
      <div class="search">
        <Icon name="search" size={16} />
        <label class="sr-only" for="search">{t("Search")}</label>
        <input
          id="search"
          type="search"
          bind:this={searchEl}
          bind:value={query}
          placeholder={t("Search")}
          autocomplete="off"
          spellcheck="false"
        />
        <Kbd>/</Kbd>
      </div>
      <div class="filters row">
        <div class="grow">
          <Select
            label={t("Type")}
            hideLabel
            bind:value={typeFilter}
            options={[
              { value: "", label: t("All types") },
              ...CREATABLE.concat("alias").map((ty) => ({ value: ty, label: typeLabel(ty) })),
            ]}
          />
        </div>
        <Select
          label={t("Sort by")}
          hideLabel
          value={sort}
          onchange={setSort}
          options={[
            { value: "name", label: t("Name (A–Z)") },
            { value: "updated", label: t("Recently updated") },
            { value: "created", label: t("Recently created") },
          ]}
        />
        <IconButton icon="keyboard" label={t("Keyboard shortcuts")} onclick={() => (shortcuts = true)} />
        <span class="phone-only"><IconButton icon="lock" label={t("Lock")} onclick={() => lockNow("manual")} /></span>
      </div>
      {#if filter.kind === "vault" && vault && !vault.verified}
        <div class="vault-unverified"><VerifyOwner vaultId={vault.id} /></div>
      {/if}
    </header>

    {#if list.length}
      <ItemList items={list} {selectedId} {base} {selecting} {checked} ontoggle={toggle} />
    {:else if query || typeFilter}
      <EmptyState icon="search" title={t("Nothing matches")} body={t("Try other words, or clear the filters.")}>
        <Button onclick={() => ((query = ""), (typeFilter = ""))}>{t("Clear search")}</Button>
      </EmptyState>
    {:else if filter.kind === "trash"}
      <EmptyState
        icon="trash"
        title={t("Trash is empty")}
        body={t("Items you delete stay here for 30 days, then they're removed for good.")}
      />
    {:else if filter.kind === "favorites"}
      <EmptyState icon="star" title={t("No favorites yet")} body={t("Mark items with the star to keep them at hand here.")} />
    {:else}
      <EmptyState
        icon="vault"
        title={t("Your vault is empty")}
        body={t("Bring your passwords from another manager in a couple of minutes, or add your first item.")}
      >
        <Button variant="primary" icon="upload" href="/import" onclick={(e: MouseEvent) => (e.preventDefault(), navigate("/import"))}>
          {t("Import passwords")}
        </Button>
        <Button icon="plus" onclick={() => navigate(href(base, { new: "login" }))}>{t("Add an item")}</Button>
      </EmptyState>
    {/if}
  </section>

  <section class="detail-pane" aria-label={t("Item details")}>
    {#if newType}
      {#if targetVault}
        <ItemEditor
          initial={blank(CREATABLE.includes(newType) ? newType : "login")}
          isNew
          vaultId={targetVault}
          vaults={writable}
          onsave={save}
          oncancel={() => navigate(base, { force: true })}
        />
      {:else}
        <EmptyState icon="folder" title={t("Choose a vault first")} body={t("Pick a vault you can edit in the sidebar.")} />
      {/if}
    {:else if selected && editing && canWrite(selected.vaultId)}
      <ItemEditor
        initial={selected.payload}
        isNew={false}
        vaultId={selected.vaultId}
        vaults={writable}
        onsave={save}
        oncancel={() => navigate(href(base, { id: selected.id }), { force: true })}
      />
    {:else if selected}
      <ItemDetail
        item={selected}
        readonly={!canWrite(selected.vaultId)}
        unverified={unverified(selected.vaultId)}
        {base}
        vaults={writable}
        ontrash={() => trash(selected)}
        ondelete={() => destroy(selected)}
      />
    {:else if selectedId}
      <EmptyState icon="info" title={t("This item is gone")} body={t("It may have been deleted on another device.")} />
    {:else}
      <div class="placeholder">
        <Icon name="vault" size={40} />
        <p>{t("Select an item to see its details.")}</p>
      </div>
    {/if}
  </section>
</div>

<Dialog bind:open={shortcuts} title={t("Keyboard shortcuts")}>
  <dl class="keys">
    <div>
      <dt><Kbd>/</Kbd> <span class="muted">{t("or")}</span> <Kbd>Ctrl K</Kbd></dt>
      <dd>{t("Search")}</dd>
    </div>
    <div>
      <dt><Kbd>↑</Kbd> <Kbd>↓</Kbd></dt>
      <dd>{t("Move through the list")}</dd>
    </div>
    <div>
      <dt><Kbd>Enter</Kbd></dt>
      <dd>{t("Open the item")}</dd>
    </div>
    <div>
      <dt><Kbd>N</Kbd></dt>
      <dd>{t("New item")}</dd>
    </div>
    <div>
      <dt><Kbd>E</Kbd></dt>
      <dd>{t("Edit the open item")}</dd>
    </div>
    <div>
      <dt><Kbd>Esc</Kbd></dt>
      <dd>{t("Close or cancel")}</dd>
    </div>
    <div>
      <dt><Kbd>Ctrl Alt L</Kbd></dt>
      <dd>{t("Lock now")}</dd>
    </div>
    <div>
      <dt><Kbd>?</Kbd></dt>
      <dd>{t("Show this help")}</dd>
    </div>
  </dl>
</Dialog>

<style>
  .split {
    display: grid;
    grid-template-columns: minmax(18rem, 24rem) 1fr;
    height: 100%;
    min-height: 0;
  }
  .list-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid var(--border);
    background: var(--surface);
  }
  .bulk {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    flex-wrap: wrap;
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .bulk .all {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    cursor: pointer;
  }
  .bulk input {
    width: 1.1rem;
    height: 1.1rem;
    accent-color: var(--accent);
  }
  .list-head {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4) var(--sp-4) var(--sp-3);
    border-bottom: 1px solid var(--border);
  }
  h1 {
    font-size: var(--fs-xl);
    outline: none;
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: 0 var(--sp-2) 0 var(--sp-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--bg);
    color: var(--muted);
  }
  .search:focus-within {
    border-color: var(--focus);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    min-height: var(--control-h);
    font-size: var(--fs-md);
    outline: none;
    color: var(--text);
  }
  .filters {
    flex-wrap: nowrap;
  }
  .filters > :global(*:not(button)) {
    flex: 1 1 0;
    min-width: 0;
  }
  .filters :global(select) {
    width: 100%;
    min-width: 0;
    text-overflow: ellipsis;
  }
  .phone-only {
    display: none;
  }
  /* On a wide screen with an item open, the item's own banner says it. */
  @media (min-width: 900px) {
    .detail-open .vault-unverified {
      display: none;
    }
  }
  .detail-pane {
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
  }
  .placeholder {
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    align-items: center;
    justify-content: center;
    color: var(--muted);
  }
  .keys {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    margin: 0;
  }
  .keys div {
    display: grid;
    grid-template-columns: 11rem 1fr;
    align-items: center;
  }
  .keys dd {
    margin: 0;
    font-size: var(--fs-sm);
  }
  @media (max-width: 899px) {
    .split {
      grid-template-columns: 1fr;
    }
    .list-pane {
      border-right: 0;
    }
    .detail-pane {
      display: none;
    }
    .phone-only {
      display: inline-flex;
    }
    .detail-open .list-pane {
      display: none;
    }
    .detail-open .detail-pane {
      display: block;
    }
  }
</style>
