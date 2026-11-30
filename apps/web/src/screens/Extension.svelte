<script lang="ts">
  // "Install the extension": the packages this instance hands out (/ext/index.json, written by
  // `pnpm run provision-extension`). Reachable signed in (in the vault) or not (standalone).
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import { copy } from "../lib/clipboard.ts";
  import { loadExtIndex, type ExtIndex } from "../lib/ext-index.ts";
  import { fmtDate, t } from "../lib/i18n.svelte.ts";
  import { fmtSize } from "../lib/items.ts";
  import { link, route } from "../lib/router.svelte.ts";

  let { standalone = false }: { standalone?: boolean } = $props();

  let index = $state<ExtIndex | null | undefined>(undefined);
  void loadExtIndex().then((i) => (index = i));
  const installed = route.query.get("installed") === "1";
  const firefoxFirst = /Firefox\//.test(navigator.userAgent);
  const host = location.host;
  const repro = $derived(
    index ? `PAOPASS_SERVER=${index.server || location.origin} PAOPASS_EXT_VERSION=${index.version} pnpm run repro` : "",
  );
</script>

{#snippet firefox(i: ExtIndex)}
  {#if i.firefox}
    <Section title="Firefox" icon="globe">
      {#if i.firefox.signed}
        <div class="row">
          <Button variant={firefoxFirst ? "primary" : "secondary"} icon="download" href={i.firefox.href}>{t("Install in Firefox")}</Button>
        </div>
        <p class="small">{t("ext.firefox")}</p>
      {:else}
        <p class="small note-warn">{t("ext.firefoxUnsigned")}</p>
      {/if}
    </Section>
  {/if}
{/snippet}

{#snippet chrome(i: ExtIndex)}
  {#if i.chrome}
    <Section title={t("Chrome and Edge")} icon="monitor">
      <div class="row">
        <Button variant={firefoxFirst ? "secondary" : "primary"} icon="download" href={i.chrome.href}>
          {t("Download for Chrome and Edge")}
        </Button>
      </div>
      <ol class="steps small">
        <li>{t("ext.chrome1")}</li>
        <li>{t("ext.chrome2")}</li>
        <li>{t("ext.chrome3")}</li>
      </ol>
      <p class="small"><strong>{t("To update:")}</strong> {t("ext.chromeUpdate")}</p>
    </Section>
  {/if}
{/snippet}

<div class={standalone ? "standalone" : "page"}>
  <div class="page-head">
    <h1 tabindex="-1">{t("Install the browser extension")}</h1>
    <p>{t("ext.explain", { host })}</p>
  </div>

  {#if installed}
    <div class="done" role="status">
      <strong>{t("The extension is installed.")}</strong>
      {t("ext.installed")}
    </div>
  {/if}

  {#if index === undefined}
    <Section><Skeleton lines={3} /></Section>
  {:else if index === null}
    <Section title={t("No extension on this server yet")} icon="package">
      <p class="small">{t("ext.none")}</p>
      <code class="cmd">pnpm run provision-extension</code>
      <code class="cmd">pnpm --filter @paopass/server run deploy</code>
    </Section>
  {:else}
    {#if firefoxFirst}{@render firefox(index)}{@render chrome(index)}{:else}{@render chrome(index)}{@render firefox(index)}{/if}

    <Section title={t("Check what you install")} icon="shield-check">
      <dl class="kv small">
        <div>
          <dt>{t("Version")}</dt>
          <dd>{index.version}</dd>
        </div>
        {#if index.commit}
          <div>
            <dt>{t("Built from")}</dt>
            <dd class="mono">
              {index.commit.slice(0, 12)}{#if index.builtAt}
                · {fmtDate(Date.parse(index.builtAt))}{/if}
              {#if index.dirty}<Badge tone="warn">{t("uncommitted changes")}</Badge>{/if}
            </dd>
          </div>
        {/if}
        {#if index.server}
          <div>
            <dt>{t("Server")}</dt>
            <dd>{index.server}</dd>
          </div>
        {/if}
        {#if index.geckoId && index.firefox}
          <div>
            <dt>{t("Firefox add-on ID")}</dt>
            <dd class="mono">{index.geckoId}</dd>
          </div>
        {/if}
      </dl>
      <ul class="list-plain files">
        {#each [index.firefox, index.chrome].filter((f) => !!f) as f (f.name)}
          <li>
            <div class="row-between">
              <strong class="mono">{f.name}</strong>
              <span class="muted xsmall">{fmtSize(f.size)}</span>
            </div>
            <div class="row hash">
              <span class="muted xsmall">SHA-256</span>
              <code class="cmd" data-testid="sha256">{f.sha256}</code>
              <Button size="sm" variant="ghost" icon="copy" onclick={() => copy(f.sha256, "SHA-256", { secret: false })}>
                {t("Copy")}
              </Button>
            </div>
          </li>
        {/each}
      </ul>
      <p class="small">{t("ext.verify")}</p>
      <code class="cmd">{repro}</code>
      {#if index.dirty}<p class="small note-warn">{t("ext.dirty")}</p>{/if}
      {#if index.firefox}<p class="small muted">{t("ext.verifyFirefox")}</p>{/if}
    </Section>
  {/if}

  {#if standalone}
    <div class="row">
      <Button variant="ghost" icon="chevron-left" href="/" onclick={link}>{t("Back to sign in")}</Button>
    </div>
  {/if}
</div>

<style>
  .standalone {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .standalone .page-head {
    margin: 0;
  }
  .done {
    padding: var(--sp-3) var(--sp-4);
    border-radius: var(--radius);
    background: var(--accent-soft);
    font-size: var(--fs-sm);
  }
  .steps {
    margin: 0;
    padding-left: var(--sp-5);
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .kv {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .kv div {
    display: grid;
    grid-template-columns: minmax(8rem, auto) 1fr;
    gap: var(--sp-3);
  }
  .kv dt {
    color: var(--muted);
  }
  .kv dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .files {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .files li {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .hash {
    flex-wrap: nowrap;
    align-items: center;
  }
  .hash .cmd {
    flex: 1;
    min-width: 0;
  }
  .cmd {
    display: block;
    font-family: var(--mono);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
    user-select: all;
  }
  .note-warn {
    margin: 0;
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--radius);
    background: var(--warn-soft);
  }
</style>
