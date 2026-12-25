<script lang="ts">
  import { type IconName } from "@paopass/ui";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import { t } from "../lib/i18n.svelte.ts";
  import { link, route } from "../lib/router.svelte.ts";

  let { onmenu, menuOpen }: { onmenu: () => void; menuOpen: boolean } = $props();
  const items = $derived<{ href: string; label: string; icon: IconName; match: string[] }[]>([
    { href: "/items", label: t("Items"), icon: "vault", match: ["/items", "/favorites", "/vaults", "/trash"] },
    { href: "/authenticator", label: t("Codes"), icon: "clock", match: ["/authenticator"] },
    { href: "/generator", label: t("Generator"), icon: "wand", match: ["/generator"] },
    { href: "/settings", label: t("Settings"), icon: "settings", match: ["/settings"] },
  ]);
  const isCurrent = (m: string[]) => m.some((p) => route.path === p || route.path.startsWith(p + "/"));
</script>

<nav class="bottom" aria-label={t("Quick navigation")}>
  {#each items as it (it.href)}
    <a href={it.href} onclick={link} aria-current={isCurrent(it.match) ? "page" : undefined}>
      <Icon name={it.icon} size={20} /><span>{it.label}</span>
    </a>
  {/each}
  <button type="button" onclick={onmenu} aria-expanded={menuOpen} aria-controls="drawer">
    <Icon name="menu" size={20} /><span>{t("More")}</span>
  </button>
</nav>

<style>
  .bottom {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    background: var(--surface);
    border-top: 1px solid var(--border);
    padding-bottom: var(--safe-bottom);
  }
  a,
  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: var(--sp-2) 0;
    min-height: 3.5rem;
    font-size: var(--fs-xs);
    color: var(--muted);
    text-decoration: none;
    border: 0;
    background: none;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  [aria-current="page"],
  [aria-expanded="true"] {
    color: var(--accent-text);
    font-weight: 650;
  }
</style>
