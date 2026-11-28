<script lang="ts">
  import { ApiError, login, recoverAccount, register, SecretKeyFormatError } from "@paopass/core";
  import { app, enterVault, plat } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";
  import { deviceName } from "../lib/platform.ts";

  const q = new URLSearchParams(location.hash.slice(1) || location.search);
  let tab = $state<"login" | "create" | "recover">(q.get("invite") ? "create" : "login");
  let recoveryKey = $state("");
  let email = $state(q.get("email") ?? "");
  let password = $state("");
  let confirm = $state("");
  let secretKey = $state("");
  let invite = $state(q.get("invite") ?? "");
  let useBootstrap = $state(false);
  let bootstrap = $state("");
  let busy = $state(false);
  let error = $state("");
  // Two-factor step: login() awaits this promise when the server asks for a code.
  let needCode = $state(false);
  let code = $state("");
  let codeResolve: ((c: string) => void) | null = null;
  let codeReject: ((e: Error) => void) | null = null;
  function askCode(): Promise<string> {
    needCode = true;
    code = "";
    busy = false;
    return new Promise((res, rej) => {
      codeResolve = res;
      codeReject = rej;
    });
  }
  function submitCode(ev: Event) {
    ev.preventDefault();
    busy = true;
    error = "";
    codeResolve?.(code);
  }

  function message(e: unknown): string {
    if (e instanceof SecretKeyFormatError) return `${t("Secret Key")}: ${e.reason === "checksum" ? "typo?" : e.reason}`;
    if (e instanceof ApiError) return e.message;
    return String((e as Error)?.message ?? e);
  }

  async function doLogin(ev: Event) {
    ev.preventDefault();
    busy = true;
    error = "";
    try {
      const { session } = await login(plat, {
        email,
        password,
        secretKey,
        deviceName: deviceName(),
        twoFactorCode: async () => {
          if (needCode) error = t("Invalid code");
          return askCode();
        },
      });
      password = "";
      enterVault(session);
    } catch (e) {
      error = message(e);
    } finally {
      busy = false;
      needCode = false;
    }
  }

  async function doRecover(ev: Event) {
    ev.preventDefault();
    error = "";
    if (password.length < 12) return (error = t("Use at least 12 characters"));
    // eslint-disable-next-line security/detect-possible-timing-attacks -- local UI check, no secret comparison
    if (password !== confirm) return (error = t("Passwords do not match"));
    busy = true;
    try {
      const r = await recoverAccount(plat, { email, recoveryKey, newPassword: password, deviceName: deviceName() });
      password = confirm = recoveryKey = "";
      app.pendingSecretKey = r.secretKey;
      app.pendingRecoveryKey = r.recoveryKey;
      enterVault(r.session);
    } catch (e) {
      error = e instanceof ApiError && e.status === 401 ? t("Invalid e-mail or recovery key") : message(e);
    } finally {
      busy = false;
    }
  }

  async function doCreate(ev: Event) {
    ev.preventDefault();
    error = "";
    if (password.length < 12) return (error = t("Use at least 12 characters"));
    // eslint-disable-next-line security/detect-possible-timing-attacks -- local UI check, no secret comparison
    if (password !== confirm) return (error = t("Passwords do not match"));
    busy = true;
    try {
      const { session, secretKey: sk } = await register(plat, {
        email,
        password,
        deviceName: deviceName(),
        ...(useBootstrap ? { bootstrap } : { invite }),
      });
      password = confirm = "";
      history.replaceState(null, "", "/");
      app.pendingSecretKey = sk;
      enterVault(session);
    } catch (e) {
      error = message(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="center-screen">
  <div class="auth">
    <div class="logo"><img src="/icon.svg" alt="" /> PaoPass</div>
    <div class="card">
      <div class="tabs" role="tablist">
        <button role="tab" class:active={tab === "login"} aria-selected={tab === "login"} onclick={() => (tab = "login")}>
          {t("Log in")}
        </button>
        <button role="tab" class:active={tab === "create"} aria-selected={tab === "create"} onclick={() => (tab = "create")}>
          {t("Create account")}
        </button>
      </div>

      {#if tab === "login" && needCode}
        <form class="stack" onsubmit={submitCode}>
          <h3>{t("Two-factor code")}</h3>
          <p class="muted small">{t("2fa.prompt")}</p>
          <!-- svelte-ignore a11y_autofocus -->
          <input
            class="mono"
            inputmode="numeric"
            autocomplete="one-time-code"
            autofocus
            required
            aria-label={t("Two-factor code")}
            bind:value={code}
          />
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Continue")}</button>
          <button type="button" class="ghost small" onclick={() => codeReject?.(new Error(t("Cancel")))}>{t("Cancel")}</button>
        </form>
      {:else if tab === "login"}
        <form class="stack" onsubmit={doLogin}>
          <label class="field"><span>{t("E-mail")}</span><input type="email" autocomplete="username" required bind:value={email} /></label>
          <label class="field">
            <span>{t("Master password")}</span><input type="password" autocomplete="current-password" required bind:value={password} />
          </label>
          <label class="field">
            <span>{t("Secret Key")}</span>
            <input class="mono" placeholder="PP1-XXXXX-XXXXX-…" autocomplete="off" spellcheck="false" required bind:value={secretKey} />
          </label>
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Log in")}</button>
          <button
            type="button"
            class="ghost small"
            onclick={() => {
              tab = "recover";
              error = "";
            }}
          >
            {t("Forgot your master password?")}
          </button>
        </form>
      {:else if tab === "recover"}
        <form class="stack" onsubmit={doRecover}>
          <h3>{t("Recover your account")}</h3>
          <p class="muted small">{t("recover.explain")}</p>
          <label class="field"><span>{t("E-mail")}</span><input type="email" autocomplete="username" required bind:value={email} /></label>
          <label class="field">
            <span>{t("Recovery key")}</span><input
              class="mono"
              placeholder="PPR1-…"
              autocomplete="off"
              spellcheck="false"
              required
              bind:value={recoveryKey}
            />
          </label>
          <label class="field">
            <span>{t("New master password")}</span><input
              type="password"
              autocomplete="new-password"
              minlength="12"
              required
              bind:value={password}
            />
          </label>
          <label class="field">
            <span>{t("Confirm master password")}</span><input type="password" autocomplete="new-password" required bind:value={confirm} />
          </label>
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Recover")}</button>
          <button type="button" class="ghost small" onclick={() => (tab = "login")}>{t("Back")}</button>
        </form>
      {:else}
        <form class="stack" onsubmit={doCreate}>
          <label class="field"><span>{t("E-mail")}</span><input type="email" autocomplete="username" required bind:value={email} /></label>
          {#if useBootstrap}
            <label class="field"><span>{t("Bootstrap token")}</span><input autocomplete="off" required bind:value={bootstrap} /></label>
          {:else}
            <label class="field">
              <span>{t("Invite code")}</span><input class="mono" autocomplete="off" required bind:value={invite} />
            </label>
          {/if}
          <label class="check small muted">
            <input type="checkbox" bind:checked={useBootstrap} />
            {t("First account on this server? Use the bootstrap token.")}
          </label>
          <label class="field">
            <span>{t("Master password")}</span><input
              type="password"
              autocomplete="new-password"
              minlength="12"
              required
              bind:value={password}
            />
          </label>
          <label class="field">
            <span>{t("Confirm master password")}</span><input type="password" autocomplete="new-password" required bind:value={confirm} />
          </label>
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Create account")}</button>
        </form>
      {/if}
    </div>
  </div>
</div>
