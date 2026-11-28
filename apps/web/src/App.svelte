<script lang="ts">
  import { app, boot } from "./lib/app.svelte.ts";
  import { t } from "./lib/i18n.ts";
  import Welcome from "./screens/Welcome.svelte";
  import Unlock from "./screens/Unlock.svelte";
  import EmergencyKit from "./screens/EmergencyKit.svelte";
  import Vault from "./screens/Vault.svelte";
  import SendView from "./screens/SendView.svelte";

  const isSend = location.pathname === "/send";
  if (!isSend) void boot();
</script>

{#if isSend}
  <SendView />
{:else if app.phase === "loading"}
  <div class="center-screen muted">{t("Working…")}</div>
{:else if app.phase === "welcome"}
  <Welcome />
{:else if app.phase === "locked"}
  <Unlock />
{:else if app.phase === "kit"}
  <EmergencyKit />
{:else}
  <Vault />
{/if}

{#if app.toast}
  <div class="toast" role="status">{app.toast}</div>
{/if}
