<script lang="ts">
  import { match, route } from "./lib/router.svelte.ts";
  import Items from "./screens/items/Items.svelte";
  import Generator from "./screens/Generator.svelte";
  import Aliases from "./screens/Aliases.svelte";
  import Sends from "./screens/Sends.svelte";
  import Health from "./screens/Health.svelte";
  import Import from "./screens/Import.svelte";
  import Share from "./screens/Share.svelte";
  import Settings from "./screens/settings/Settings.svelte";
  import NotFound from "./screens/NotFound.svelte";
  import Extension from "./screens/Extension.svelte";
  import Authenticator from "./screens/Authenticator.svelte";

  const view = $derived.by(() => {
    const p = route.path;
    if (p === "/items") return { k: "items" as const, filter: { kind: "all" as const } };
    if (p === "/favorites") return { k: "items" as const, filter: { kind: "favorites" as const } };
    if (p === "/trash") return { k: "items" as const, filter: { kind: "trash" as const } };
    const share = match("/vaults/:id/share");
    if (share) return { k: "share" as const, id: share.id! };
    const vault = match("/vaults/:id");
    if (vault) return { k: "items" as const, filter: { kind: "vault" as const, id: vault.id! } };
    if (p === "/authenticator") return { k: "authenticator" as const };
    if (p === "/generator") return { k: "generator" as const };
    if (p === "/aliases") return { k: "aliases" as const };
    if (p === "/sends") return { k: "sends" as const };
    if (p === "/health") return { k: "health" as const };
    if (p === "/import") return { k: "import" as const };
    if (p === "/extension") return { k: "extension" as const };
    if (p === "/settings") return { k: "settings" as const, section: "" };
    const st = match("/settings/:section");
    if (st) return { k: "settings" as const, section: st.section! };
    return { k: "404" as const };
  });
</script>

{#if view.k === "items"}
  <Items filter={view.filter} />
{:else if view.k === "share"}
  <Share vaultId={view.id} />
{:else if view.k === "authenticator"}
  <Authenticator />
{:else if view.k === "generator"}
  <Generator />
{:else if view.k === "aliases"}
  <Aliases />
{:else if view.k === "sends"}
  <Sends />
{:else if view.k === "health"}
  <Health />
{:else if view.k === "import"}
  <Import />
{:else if view.k === "extension"}
  <Extension />
{:else if view.k === "settings"}
  <Settings section={view.section} />
{:else}
  <NotFound />
{/if}
