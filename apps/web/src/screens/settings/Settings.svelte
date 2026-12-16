<script lang="ts">
  import { type IconName } from "@paopass/ui";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { t } from "../../lib/i18n.svelte.ts";
  import { link } from "../../lib/router.svelte.ts";
  import About from "./About.svelte";
  import Account from "./Account.svelte";
  import Activity from "./Activity.svelte";
  import Appearance from "./Appearance.svelte";
  import Data from "./Data.svelte";
  import Family from "./Family.svelte";
  import Security from "./Security.svelte";

  let { section }: { section: string } = $props();
  const s = $derived(app.session!);
  const isAdmin = $derived(s.role === "owner" || s.role === "admin");
  const sections = $derived<{ id: string; label: string; icon: IconName; hint: string }[]>([
    { id: "account", label: t("Account"), icon: "user", hint: t("E-mail, safety number, sign out") },
    { id: "security", label: t("Security"), icon: "shield", hint: t("Auto-lock, two-factor, recovery, devices") },
    { id: "extension", label: t("Browser extension"), icon: "download", hint: t("Fill passwords in Chrome, Edge and Firefox") },
    { id: "appearance", label: t("Appearance"), icon: "palette", hint: t("Theme, light or dark, language") },
    { id: "data", label: t("Import & export"), icon: "database", hint: t("Bring passwords in, take a copy out") },
    ...(isAdmin
      ? [{ id: "family", label: t("Family & invites"), icon: "users" as IconName, hint: t("Invite people, manage accounts") }]
      : []),
    { id: "activity", label: t("Activity"), icon: "activity", hint: t("Sign-ins and security events") },
    { id: "about", label: t("About"), icon: "info", hint: t("Version, source code, help") },
  ]);
  const current = $derived(sections.find((x) => x.id === section && x.id !== "extension"));
</script>

<div class="settings" class:has-section={!!current}>
  <nav class="snav" aria-label={t("Settings")}>
    {#if current}<h2 class="title">{t("Settings")}</h2>{:else}<h1 tabindex="-1" class="title">{t("Settings")}</h1>{/if}
    <ul class="list-plain">
      {#each sections as x (x.id)}
        <li>
          <a
            href={x.id === "extension" ? "/extension" : `/settings/${x.id}`}
            onclick={link}
            aria-current={section === x.id ? "page" : undefined}
          >
            <Icon name={x.icon} />
            <span class="grow"><span class="lbl">{x.label}</span><span class="hint">{x.hint}</span></span>
            <Icon name="chevron-right" size={16} />
          </a>
        </li>
      {/each}
    </ul>
  </nav>

  <div class="body">
    {#if current}
      <div class="page">
        <a class="back" href="/settings" onclick={link}><Icon name="chevron-left" />{t("Settings")}</a>
        <div class="page-head"><h1 tabindex="-1">{current.label}</h1></div>
        {#if section === "account"}<Account />
        {:else if section === "security"}<Security />
        {:else if section === "appearance"}<Appearance />
        {:else if section === "data"}<Data />
        {:else if section === "family"}<Family />
        {:else if section === "activity"}<Activity />
        {:else}<About />{/if}
      </div>
    {:else}
      <div class="placeholder muted">
        <Icon name="settings" size={36} />
        <p>{t("Choose a section.")}</p>
      </div>
    {/if}
  </div>
</div>

<style>
  .settings {
    display: grid;
    grid-template-columns: 20rem 1fr;
    height: 100%;
    min-height: 0;
  }
  .snav {
    border-right: 1px solid var(--border);
    background: var(--surface);
    padding: var(--sp-5) var(--sp-3);
    overflow-y: auto;
  }
  .title {
    font-size: var(--fs-xl);
    padding: 0 var(--sp-2) var(--sp-3);
    outline: none;
  }
  .snav a {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    padding: var(--sp-3) var(--sp-2);
    border-radius: var(--radius);
    color: var(--text);
    text-decoration: none;
  }
  .snav a:hover {
    background: var(--surface-2);
  }
  .snav a[aria-current="page"] {
    background: var(--accent-soft);
  }
  .lbl {
    display: block;
    font-weight: 600;
    font-size: var(--fs-sm);
  }
  .hint {
    display: block;
    color: var(--muted);
    font-size: var(--fs-xs);
  }
  .body {
    overflow-y: auto;
    min-height: 0;
  }
  .back {
    display: none;
    align-items: center;
    gap: var(--sp-1);
    color: var(--accent-text);
    text-decoration: none;
    font-weight: 560;
  }
  .placeholder {
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    align-items: center;
    justify-content: center;
  }
  @media (max-width: 899px) {
    .settings {
      grid-template-columns: 1fr;
    }
    .snav {
      border-right: 0;
    }
    .body,
    .has-section .snav {
      display: none;
    }
    .has-section .body {
      display: block;
    }
    .back {
      display: inline-flex;
    }
  }
</style>
