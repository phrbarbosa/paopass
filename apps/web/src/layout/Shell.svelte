<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.svelte.ts";
  import { link, route } from "../lib/router.svelte.ts";
  import BottomNav from "./BottomNav.svelte";
  import Sidebar from "./Sidebar.svelte";

  let { children }: { children: Snippet } = $props();
  let drawer = $state(false);
  let drawerEl = $state<HTMLDivElement>();
  let main: HTMLElement;
  const needs2fa = $derived.by(() => {
    void app.rev;
    return app.session?.twofaRequired ?? false;
  });
  // Phones have no extension to install (touch-only screens skip the offer).
  const offerExtension = $derived(app.offerExtension && !matchMedia("(hover: none) and (pointer: coarse)").matches);
  const warnings = $derived.by(() => {
    void app.rev;
    return app.session?.warnings.length ?? 0;
  });

  // Moving to another page: put focus on its heading so screen readers announce it.
  let lastPath = route.path;
  $effect(() => {
    const p = route.path;
    if (p === lastPath) return;
    lastPath = p;
    drawer = false;
    queueMicrotask(() => (main.querySelector<HTMLElement>("h1") ?? main).focus({ preventScroll: true }));
  });

  $effect(() => {
    if (!drawer || !drawerEl) return;
    const el = drawerEl;
    el.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") drawer = false;
      if (e.key !== "Tab") return;
      const f = [...el.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)")];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) {
        e.preventDefault();
        f.at(-1)!.focus();
      } else if (!e.shiftKey && document.activeElement === f.at(-1)) {
        e.preventDefault();
        f[0]!.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
</script>

<a class="skip-link" href="#main">{t("Skip to content")}</a>
<div class="app">
  <div class="desktop-side"><Sidebar /></div>

  {#if drawer}
    <div class="scrim" role="presentation" onclick={() => (drawer = false)}></div>
    <div class="drawer" id="drawer" role="dialog" aria-modal="true" aria-label={t("Menu")} bind:this={drawerEl}>
      <Sidebar onnavigate={() => (drawer = false)} />
    </div>
  {/if}

  <div class="content">
    {#if app.offline}
      <div class="banner" role="status">
        <Icon name="globe" size={16} />{t("Offline — showing the copy saved on this device. Changes need a connection.")}
      </div>
    {/if}
    {#if needs2fa}
      <div class="banner warn" role="alert">
        <Icon name="shield" size={16} />{t("Your administrator requires two-factor sign-in. Changes are blocked until you turn it on.")}
        <a href="/settings/security" onclick={link}>{t("Turn it on")}</a>
      </div>
    {/if}
    {#if warnings}
      <div class="banner warn" role="alert"><Icon name="warning" size={16} />{t("integrity.explain")}</div>
    {/if}
    {#if offerExtension}
      <!-- Once, right after sign-up (also through an invite): the safer client on computers. -->
      <aside class="banner offer" aria-label={t("Browser extension")} data-testid="extension-offer">
        <Icon name="download" size={16} /><span class="grow">{t("extension.offer")}</span>
        <a
          href="/extension"
          onclick={(e) => {
            app.offerExtension = false;
            link(e);
          }}
        >
          {t("Install the extension")}
        </a>
        <IconButton icon="x" label={t("Not now")} size="sm" onclick={() => (app.offerExtension = false)} />
      </aside>
    {/if}
    <main id="main" tabindex="-1" bind:this={main}>{@render children()}</main>
    <div class="mobile-nav"><BottomNav onmenu={() => (drawer = !drawer)} menuOpen={drawer} /></div>
  </div>
</div>

<style>
  .app {
    display: grid;
    grid-template-columns: var(--sidebar-w) 1fr;
    height: 100dvh;
  }
  .desktop-side {
    min-height: 0;
  }
  .content {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  main {
    flex: 1;
    min-height: 0;
    overflow: auto;
    outline: none;
  }
  .banner {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
    padding: var(--sp-2) var(--sp-4);
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-sm);
  }
  .banner.warn {
    background: var(--warn-soft);
  }
  .mobile-nav {
    display: none;
  }
  .scrim {
    position: fixed;
    inset: 0;
    background: var(--overlay);
    z-index: 40;
  }
  .drawer {
    position: fixed;
    inset: 0 auto 0 0;
    width: min(300px, 86vw);
    z-index: 41;
    box-shadow: var(--shadow-lg);
    animation: slide var(--dur) var(--ease);
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
  }
  @media (max-width: 899px) {
    .app {
      grid-template-columns: 1fr;
      --toast-offset: 4rem;
    }
    .desktop-side {
      display: none;
    }
    .mobile-nav {
      display: block;
    }
  }
</style>
