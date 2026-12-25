<script lang="ts">
  import { authenticatorEntries, matchesAuthenticator, type AuthenticatorEntry, type TotpParams } from "@paopass/core";
  import Avatar from "@paopass/ui/components/Avatar.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import EmptyState from "@paopass/ui/components/EmptyState.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import Switch from "@paopass/ui/components/Switch.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { copy } from "../lib/clipboard.ts";
  import { CodeCache } from "../lib/code-cache.ts";
  import { run } from "../lib/errors.ts";
  import { t, tn } from "../lib/i18n.svelte.ts";
  import { href, navigate } from "../lib/router.svelte.ts";
  import { setStartScreen, startScreen } from "../lib/start.ts";

  const s = $derived(app.session!);
  let query = $state("");
  let openFirst = $state(startScreen() === "authenticator");
  let now = $state(Date.now());

  const entries = $derived.by((): AuthenticatorEntry[] => {
    void app.rev;
    return authenticatorEntries(s.items());
  });
  const shown = $derived(entries.filter((e) => matchesAuthenticator(e, query)));
  const vaults = $derived.by(() => {
    void app.rev;
    return s.vaults();
  });
  const canWrite = (vaultId: string) => {
    const v = vaults.find((x) => x.id === vaultId);
    return !!v && v.role !== "read" && v.verified !== false;
  };

  const cache = new CodeCache();
  const params = (uri: string) => cache.params(uri);
  let codes = $state<Record<string, string>>({});
  const id = (e: AuthenticatorEntry) => `${e.itemId}:${e.key}`;
  async function tick() {
    now = Date.now();
    const next: Record<string, string> = {};
    for (const e of entries) next[id(e)] = await cache.code(e.uri, now);
    codes = next;
  }
  $effect(() => {
    void entries;
    void tick();
    const h = setInterval(() => void tick(), 1000);
    return () => clearInterval(h);
  });

  const remaining = (p: TotpParams) => p.period - (Math.floor(now / 1000) % p.period);
  const pretty = (c: string) => (c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c.length === 8 ? `${c.slice(0, 4)} ${c.slice(4)}` : c);

  /** Name for buttons: an item can have several codes, so the subtitle tells them apart. */
  const named = (e: AuthenticatorEntry) => (e.subtitle ? `${e.title || t("Untitled")} · ${e.subtitle}` : e.title || t("Untitled"));
  function copyCode(e: AuthenticatorEntry) {
    const c = codes[id(e)];
    if (c) void copy(c, t("Code of {title}", { title: e.title || t("Untitled") }));
  }
  function toggleFavorite(e: AuthenticatorEntry) {
    const it = s.item(e.itemId);
    if (!it) return;
    void run(() => s.updateItem(it.id, { ...it.payload, totpFavorite: !e.favorite || undefined, updatedAt: Date.now() }));
  }
  function setOpenFirst(v: boolean) {
    openFirst = v;
    setStartScreen(v ? "authenticator" : "items");
  }
</script>

<div class="page">
  <header class="head">
    <div class="row-between">
      <div class="grow">
        <h1 tabindex="-1">{t("Authenticator")}</h1>
        <p class="muted xsmall">{tn(entries.length, "{n} code", "{n} codes")}</p>
      </div>
    </div>
    <div class="search">
      <Icon name="search" size={16} />
      <label class="sr-only" for="auth-search">{t("Search")}</label>
      <input id="auth-search" type="search" bind:value={query} placeholder={t("Search")} autocomplete="off" spellcheck="false" />
    </div>
    <Switch
      label={t("Open first")}
      hint={t("Show this screen first when you unlock, on this device.")}
      checked={openFirst}
      onchange={setOpenFirst}
    />
  </header>

  {#if shown.length}
    <ul class="codes" aria-label={t("One-time codes")} data-testid="authenticator-list">
      {#each shown as e (id(e))}
        {@const p = params(e.uri)}
        {@const c = codes[id(e)] ?? ""}
        <li>
          <Avatar text={e.title || "?"} />
          <a
            class="txt"
            href={href("/items", { id: e.itemId })}
            onclick={(ev) => (ev.preventDefault(), navigate(href("/items", { id: e.itemId })))}
          >
            <span class="title truncate">{e.title || t("Untitled")}</span>
            {#if e.subtitle}<span class="sub truncate">{e.subtitle}</span>{/if}
          </a>
          {#if p}
            {@const left = remaining(p)}
            <button
              type="button"
              class="code mono"
              class:low={left <= 5}
              onclick={() => copyCode(e)}
              aria-label="{t('Copy')} {t('Code of {title}', { title: named(e) })}"
              data-testid="totp-code"
            >
              {pretty(c)}
            </button>
            <svg class="ring" class:low={left <= 5} viewBox="0 0 36 36" width="22" height="22" aria-hidden="true">
              <circle cx="18" cy="18" r="15" fill="none" stroke-width="4" class="bg" />
              <circle
                cx="18"
                cy="18"
                r="15"
                fill="none"
                stroke-width="4"
                class="fg"
                stroke-dasharray="94.25"
                stroke-dashoffset={94.25 * (1 - left / p.period)}
              />
            </svg>
            <span class="sr-only">{t("{n} seconds left", { n: left })}</span>
            <IconButton icon="copy" label="{t('Copy')} {t('Code of {title}', { title: named(e) })}" onclick={() => copyCode(e)} />
          {:else}
            <span class="muted small">{t("Invalid one-time code setup")}</span>
          {/if}
          {#if canWrite(e.vaultId)}
            <IconButton
              icon="star"
              label={e.favorite ? t("Unpin {title}", { title: named(e) }) : t("Pin {title} to the top", { title: named(e) })}
              pressed={e.favorite}
              class={e.favorite ? "fav-on" : ""}
              onclick={() => toggleFavorite(e)}
            />
          {:else if e.favorite}
            <span class="fav-ro" title={t("Favorite")}><Icon name="star" size={16} label={t("Favorite")} /></span>
          {/if}
        </li>
      {/each}
    </ul>
  {:else if query}
    <EmptyState icon="search" title={t("Nothing matches")} body={t("Try other words, or clear the filters.")}>
      <Button onclick={() => (query = "")}>{t("Clear search")}</Button>
    </EmptyState>
  {:else}
    <EmptyState
      icon="clock"
      title={t("No one-time codes yet")}
      body={t("Add the two-factor secret (or otpauth:// link) to a login, and its code shows up here.")}
    >
      <Button icon="plus" onclick={() => navigate(href("/items", { new: "login" }))}>{t("Add an item")}</Button>
    </EmptyState>
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    max-width: 48rem;
    margin: 0 auto;
    width: 100%;
  }
  .head {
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
  .codes {
    list-style: none;
    margin: 0;
    padding: var(--sp-2);
    overflow-y: auto;
    flex: 1;
    min-height: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--radius);
    min-height: 3.75rem;
  }
  li:hover,
  li:focus-within {
    background: var(--surface-2);
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
    margin-left: var(--sp-1);
    color: var(--text);
    text-decoration: none;
  }
  .title {
    font-weight: 560;
  }
  .sub {
    font-size: var(--fs-sm);
    color: var(--muted);
  }
  .code {
    border: 0;
    background: none;
    cursor: pointer;
    padding: var(--sp-1) var(--sp-2);
    border-radius: var(--radius-sm);
    font-size: var(--fs-xl);
    font-weight: 650;
    letter-spacing: 0.06em;
    font-variant-numeric: tabular-nums;
    color: var(--accent-text);
    white-space: nowrap;
  }
  .code:hover {
    background: var(--accent-soft);
  }
  .code.low {
    color: var(--danger);
  }
  .ring {
    transform: rotate(-90deg);
    flex: none;
  }
  .bg {
    stroke: var(--border);
  }
  .fg {
    stroke: var(--accent);
    transition: stroke-dashoffset 1s linear;
  }
  .ring.low .fg {
    stroke: var(--danger);
  }
  li :global(.fav-on) {
    color: var(--warn);
  }
  li :global(.fav-on svg) {
    fill: currentColor;
  }
  .fav-ro {
    display: inline-grid;
    place-items: center;
    width: var(--control-h);
    color: var(--warn);
  }
  @media (max-width: 599px) {
    .code {
      font-size: var(--fs-lg);
      padding: var(--sp-1);
    }
    .ring {
      display: none;
    }
  }
</style>
