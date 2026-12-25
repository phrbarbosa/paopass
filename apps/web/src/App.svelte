<script lang="ts">
  import ConfirmHost from "@paopass/ui/components/ConfirmHost.svelte";
  import ChallengeHost from "./components/ChallengeHost.svelte";
  import Spinner from "@paopass/ui/components/Spinner.svelte";
  import Toaster from "@paopass/ui/components/Toaster.svelte";
  import { app, boot } from "./lib/app.svelte.ts";
  import { t } from "./lib/i18n.svelte.ts";
  import { navigate, route } from "./lib/router.svelte.ts";
  import Shell from "./layout/Shell.svelte";
  import Welcome from "./screens/auth/Welcome.svelte";
  import Unlock from "./screens/auth/Unlock.svelte";
  import Kit from "./screens/auth/Kit.svelte";
  import SendView from "./screens/SendView.svelte";
  import Extension from "./screens/Extension.svelte";
  import AuthLayout from "./screens/auth/AuthLayout.svelte";
  import Routes from "./Routes.svelte";
  import { START_PATH, startScreen } from "./lib/start.ts";

  const isPublicSend = route.path === "/send";
  if (!isPublicSend) void boot();

  // "/" is not a page of its own: send people to their items.
  $effect(() => {
    if (app.phase === "vault" && (route.path === "/" || route.path === "/index.html"))
      void navigate(START_PATH[startScreen()], { replace: true });
  });
</script>

{#if isPublicSend}
  <SendView />
{:else if app.phase === "loading"}
  <div class="center" role="status"><Spinner size={28} label={t("Loading…")} /></div>
{:else if route.path === "/extension" && !app.signInForExtension && (app.phase === "welcome" || app.phase === "locked")}
  <!-- Install the extension, before signing in (a new computer): the same page, outside the vault. -->
  <AuthLayout wide><Extension standalone /></AuthLayout>
{:else if app.phase === "welcome"}
  <Welcome />
{:else if app.phase === "locked"}
  <Unlock />
{:else if app.phase === "kit"}
  <Kit />
{:else}
  <Shell><Routes /></Shell>
{/if}

<Toaster />
<ConfirmHost />
<ChallengeHost />

<style>
  .center {
    display: grid;
    place-items: center;
    min-height: 100dvh;
    color: var(--muted);
  }
</style>
