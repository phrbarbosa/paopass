<script lang="ts">
  import { app, enterVault } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";

  let password = $state("");
  let busy = $state(false);
  let error = $state("");

  async function unlock(ev: Event) {
    ev.preventDefault();
    if (!app.locked) return;
    busy = true;
    error = "";
    try {
      const s = await app.locked.unlock(password);
      password = "";
      enterVault(s);
    } catch {
      error = t("Wrong master password");
    } finally {
      busy = false;
    }
  }

  async function other() {
    if (!confirm(t("Use another account") + "?")) return;
    await app.locked?.forget();
    app.locked = null;
    app.phase = "welcome";
  }
</script>

<div class="center-screen">
  <div class="auth">
    <div class="logo"><img src="/icon.svg" alt="" /> PaoPass</div>
    <form class="card stack" onsubmit={unlock}>
      <h2>{t("Locked")}</h2>
      <p class="muted small">{app.locked?.email}</p>
      <input type="email" autocomplete="username" value={app.locked?.email} hidden readonly />
      <label class="field">
        <span>{t("Master password")}</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input type="password" autocomplete="current-password" autofocus required bind:value={password} />
      </label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Unlock")}</button>
      <button type="button" class="ghost small" onclick={other}>{t("Use another account")}</button>
    </form>
  </div>
</div>
