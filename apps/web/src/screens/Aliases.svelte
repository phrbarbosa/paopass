<script lang="ts">
  import type { AliasInfo } from "@paopass/core";
  import { confirmAction } from "@paopass/ui";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import EmptyState from "@paopass/ui/components/EmptyState.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import Switch from "@paopass/ui/components/Switch.svelte";
  import TextField from "@paopass/ui/components/TextField.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { copy } from "../lib/clipboard.ts";
  import { friendlyError, run } from "../lib/errors.ts";
  import { fmtRelative, t, tn } from "../lib/i18n.svelte.ts";

  const s = $derived(app.session!);
  let domain = $state<string | null>(null);
  let list = $state<AliasInfo[]>([]);
  let prefix = $state("");
  let note = $state("");
  let busy = $state(false);
  let loaded = $state(false);
  let loadError = $state("");
  let filter = $state("");

  async function load() {
    try {
      const r = await s.aliases();
      domain = r.domain;
      list = r.aliases.sort((a, b) => b.createdAt - a.createdAt);
      loadError = "";
    } catch (e) {
      loadError = friendlyError(e);
    } finally {
      loaded = true;
    }
  }
  void load();
  const shown = $derived(filter ? list.filter((a) => a.address.includes(filter.toLowerCase())) : list);

  async function create(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    const mode = prefix.trim() ? "custom" : "random";
    const r = await run(() =>
      s.createAlias({ mode, prefix: mode === "custom" ? prefix.trim().toLowerCase() : undefined, note: note || undefined }),
    );
    busy = false;
    if (!r) return;
    prefix = note = "";
    await copy(r.address, t("New alias"), { secret: false });
    await load();
  }
  async function toggle(a: AliasInfo) {
    await run(
      () => s.setAliasEnabled(a.address, !a.enabled),
      a.enabled ? t("Alias paused: senders now get a bounce.") : t("Alias active again."),
    );
    await load();
  }
  async function remove(a: AliasInfo) {
    const ok = await confirmAction({
      title: t("Delete {address}?", { address: a.address }),
      message: t("alias.deleteWarn"),
      confirmLabel: t("Delete alias"),
      danger: true,
    });
    if (!ok) return;
    await run(() => s.deleteAlias(a.address), t("Alias deleted"));
    await load();
  }
</script>

<div class="page">
  <div class="page-head">
    <h1 tabindex="-1">{t("E-mail aliases")}</h1>
    <p>{t("aliases.explain")}</p>
  </div>

  {#if !loaded}
    <Section><Skeleton lines={4} /></Section>
  {:else if loadError}
    <Section>
      <p class="error-text" role="alert">{loadError}</p>
      <Button onclick={load}>{t("Try again")}</Button>
    </Section>
  {:else if !domain}
    <EmptyState icon="at" title={t("Aliases aren't set up on this server")} body={t("aliases.disabled")} />
  {:else}
    <Section title={t("New alias")} icon="plus" description={t("Mail sent to the alias arrives at {email}.", { email: s.email })}>
      <form class="create" onsubmit={create}>
        <TextField
          label={t("Prefix (optional)")}
          bind:value={prefix}
          placeholder={t("e.g. netflix")}
          maxlength={32}
          hint={t("Leave empty for a random address.")}
          autocomplete="off"
          spellcheck={false}
        />
        <TextField label={t("Note (optional)")} bind:value={note} maxlength={200} placeholder={t("Where you used it")} autocomplete="off" />
        <div><Button variant="primary" type="submit" icon="plus" loading={busy}>{t("Create and copy")}</Button></div>
      </form>
    </Section>

    <Section title={tn(list.length, "{n} alias", "{n} aliases")}>
      {#snippet actions()}
        {#if list.length > 6}<TextField label={t("Filter")} hideLabel bind:value={filter} placeholder={t("Filter")} type="search" />{/if}
      {/snippet}
      {#if !list.length}
        <p class="muted small">{t("You have no aliases yet. Create one for the next site you sign up to.")}</p>
      {:else}
        <ul class="list-plain rows">
          {#each shown as a (a.address)}
            <li class="row-item alias">
              <div class="grow">
                <div class="row">
                  <span class="mono truncate addr">{a.address}</span>
                  {#if !a.enabled}<Badge tone="warn">{t("Paused")}</Badge>{/if}
                </div>
                <p class="muted xsmall">
                  {tn(a.forwarded, "{n} forwarded", "{n} forwarded")} · {tn(a.blocked, "{n} blocked", "{n} blocked")}
                  {#if a.lastForwardedAt}
                    · {t("last mail {when}", { when: fmtRelative(a.lastForwardedAt) })}{/if}
                </p>
              </div>
              <IconButton
                icon="copy"
                label={t("Copy {address}", { address: a.address })}
                onclick={() => copy(a.address, t("Alias"), { secret: false })}
              />
              <Switch label={t("Active: {address}", { address: a.address })} checked={a.enabled} onchange={() => toggle(a)} />
              <IconButton icon="trash" label={t("Delete {address}", { address: a.address })} onclick={() => remove(a)} />
            </li>
          {/each}
        </ul>
      {/if}
    </Section>
  {/if}
</div>

<style>
  .create {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
    align-items: start;
  }
  .create > div {
    grid-column: 1 / -1;
  }
  .addr {
    font-size: var(--fs-sm);
  }
  .alias :global(.sw) {
    gap: var(--sp-2);
  }
  .alias :global(.sw .txt) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  @media (max-width: 640px) {
    .create {
      grid-template-columns: 1fr;
    }
  }
</style>
