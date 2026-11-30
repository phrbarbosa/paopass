<script lang="ts">
  import brand from "virtual:brand";
  import { login, parseSetupCode, recoverAccount, register } from "@paopass/core";
  import { authenticate } from "../../lib/webauthn.ts";
  import QrScanner from "../../components/QrScanner.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Tabs from "@paopass/ui/components/Tabs.svelte";
  import TextField from "@paopass/ui/components/TextField.svelte";
  import MasterPasswordField from "../../components/MasterPasswordField.svelte";
  import { app, enterVault, plat } from "../../lib/app.svelte.ts";
  import { friendlyError } from "../../lib/errors.ts";
  import { t } from "../../lib/i18n.svelte.ts";
  import { awaitingOwner } from "../../lib/instance.ts";
  import { canScanQr, deviceName } from "../../lib/platform.ts";
  import { link } from "../../lib/router.svelte.ts";
  import AuthLayout from "./AuthLayout.svelte";

  // Invite links: /#invite=<code>&email=<addr>&fp=<inviter's safety number> (the fragment never
  // reaches the server).
  const q = new URLSearchParams(location.hash.slice(1) || location.search);
  let tab = $state<"login" | "signup">(q.get("invite") ? "signup" : "login");
  let recovering = $state(app.startRecovery);
  app.startRecovery = false;
  let email = $state(q.get("email") ?? "");
  let busy = $state(false);
  let error = $state("");

  // ---------------------------------------------------------------- sign in
  let password = $state("");
  let secretKey = $state("");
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
  function submitCode(ev: SubmitEvent) {
    ev.preventDefault();
    busy = true;
    error = "";
    codeResolve?.(code.trim());
  }
  function cancelCode() {
    codeReject?.(new DOMException("cancelled", "AbortError"));
  }

  // Security key first (phishing-resistant); if the person cancels it, offer the code instead.
  let keyFailed = $state(false);
  async function doLogin(ev?: SubmitEvent) {
    ev?.preventDefault();
    busy = true;
    error = "";
    try {
      const { session } = await login(plat, {
        email,
        password,
        secretKey,
        deviceName: deviceName(),
        webauthn: keyFailed ? undefined : authenticate,
        twoFactorCode: async () => {
          if (needCode) error = t("That code didn't work. Try the newest code from your app.");
          return askCode();
        },
      });
      password = "";
      keyFailed = false;
      enterVault(session);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        // Cancelled the code step: back to the form.
      } else if (
        e instanceof Error &&
        (e.name === "NotAllowedError" || e.name === "InvalidStateError" || /webauthn|authenticat/i.test(e.message))
      ) {
        keyFailed = true;
        error = t("The security key step was cancelled. Sign in again to use a one-time code instead.");
      } else error = friendlyError(e);
    } finally {
      busy = false;
      needCode = false;
    }
  }

  // ---------------------------------------------------------------- setup code (another device shows it)
  let setupOpen = $state(false);
  let setupText = $state("");
  let setupError = $state("");
  let scanning = $state(false);
  function applySetupCode(text: string) {
    setupError = "";
    try {
      const c = parseSetupCode(text.trim());
      if (c.origin !== location.origin) {
        setupError = t("This code is for {origin}. Open that address to sign in.", { origin: c.origin });
        return;
      }
      email = c.email;
      secretKey = c.secretKey;
      setupOpen = false;
      scanning = false;
      setupText = "";
      queueMicrotask(() => document.getElementById("login-password")?.focus());
    } catch {
      setupError = t("That isn't a valid setup code. It starts with PPS1-.");
    }
  }

  // ---------------------------------------------------------------- create account
  let step = $state(1);
  let invite = $state(q.get("invite") ?? "");
  let useBootstrap = $state(false);
  let bootstrap = $state("");
  // A fresh server (setup token configured, no account yet) opens on "Create account", ready for
  // the setup token, unless the person already started typing or switched screens.
  let setupMode = $state(false);
  if (!q.get("invite"))
    void awaitingOwner(plat.baseUrl).then((yes) => {
      if (!yes) return;
      setupMode = true;
      if (!invite) useBootstrap = true;
      if (tab === "login" && !recovering && !needCode && !email && !password && !secretKey) tab = "signup";
    });
  let newPassword = $state("");
  let confirmPw = $state("");
  let breached = $state<number | null>(null);
  let withRecovery = $state(true);
  let pwField = $state<{ checkBreach(): Promise<number> }>();
  const steps = $derived([t("Account"), t("Master password"), t("Secret Key")]);

  async function nextStep(ev: SubmitEvent) {
    ev.preventDefault();
    error = "";
    if (step === 2) {
      if (newPassword.length < 12) return (error = t("Use at least 12 characters."));
      if (newPassword !== confirmPw) return (error = t("The passwords don't match."));
      busy = true;
      const n = (await pwField?.checkBreach()) ?? 0;
      busy = false;
      if (n > 0) return;
    }
    if (step < 3) {
      step++;
      return;
    }
    busy = true;
    try {
      const { session, secretKey: sk } = await register(plat, {
        email,
        password: newPassword,
        deviceName: deviceName(),
        ...(useBootstrap ? { bootstrap } : { invite }),
      });
      // The inviter's safety number came with the link, outside the server: confirm them if it matches.
      const inviter = !useBootstrap ? q.get("fp") : null;
      if (inviter) await session.confirmInviter(inviter).catch(() => false);
      if (withRecovery) app.pendingRecoveryKey = await session.setupRecovery(newPassword).catch(() => "");
      newPassword = confirmPw = "";
      history.replaceState(null, "", "/");
      app.pendingSecretKey = sk;
      enterVault(session);
    } catch (e) {
      error = friendlyError(e);
    } finally {
      busy = false;
    }
  }

  // ---------------------------------------------------------------- recover
  let recoveryKey = $state("");
  async function doRecover(ev: SubmitEvent) {
    ev.preventDefault();
    error = "";
    if (newPassword.length < 12) return (error = t("Use at least 12 characters."));
    if (newPassword !== confirmPw) return (error = t("The passwords don't match."));
    busy = true;
    try {
      if ((await pwField?.checkBreach()) ?? 0) return;
      const r = await recoverAccount(plat, { email, recoveryKey, newPassword, deviceName: deviceName() });
      newPassword = confirmPw = recoveryKey = "";
      app.pendingSecretKey = r.secretKey;
      app.pendingRecoveryKey = r.recoveryKey;
      enterVault(r.session);
    } catch (e) {
      error = friendlyError(e);
    } finally {
      busy = false;
    }
  }

  function setRecovering(v: boolean) {
    recovering = v;
    error = "";
  }
  $effect(() => {
    void tab;
    error = "";
    step = 1;
  });
</script>

<AuthLayout wide={tab === "signup" && !recovering}>
  {#if needCode}
    <form class="stack" onsubmit={submitCode}>
      <div class="head">
        <span class="badge-ico"><Icon name="shield-check" size={22} /></span>
        <h1>{t("Two-factor code")}</h1>
        <p class="muted">{t("2fa.prompt")}</p>
      </div>
      <TextField
        label={t("Two-factor code")}
        bind:value={code}
        inputmode="numeric"
        autocomplete="one-time-code"
        mono
        required
        autofocus
        hint={t("6 digits from your authenticator app, or one of your recovery codes.")}
        error={error || undefined}
      />
      <Button variant="primary" type="submit" size="lg" full loading={busy}>{t("Continue")}</Button>
      <Button variant="ghost" full onclick={cancelCode}>{t("Back")}</Button>
    </form>
  {:else if recovering}
    <form class="stack" onsubmit={doRecover}>
      <div class="head">
        <h1>{t("Reset your master password")}</h1>
        <p class="muted">{t("recover.explain")}</p>
      </div>
      <TextField label={t("E-mail")} type="email" bind:value={email} autocomplete="username" required />
      <SecretField
        label={t("Recovery key")}
        bind:value={recoveryKey}
        autocomplete="off"
        required
        hint={t("Starts with PPR1- and is printed on your Recovery Kit.")}
      />
      <MasterPasswordField label={t("New master password")} bind:value={newPassword} bind:breached bind:this={pwField} />
      <SecretField label={t("Confirm the new master password")} bind:value={confirmPw} autocomplete="new-password" required />
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
      <Button variant="primary" type="submit" size="lg" full loading={busy}>{t("Reset and sign in")}</Button>
      <Button variant="ghost" full icon="chevron-left" onclick={() => setRecovering(false)}>{t("Back to sign in")}</Button>
    </form>
  {:else}
    <Tabs
      label={brand.name}
      bind:value={tab}
      tabs={[
        { id: "login", label: t("Sign in") },
        { id: "signup", label: t("Create account") },
      ]}
    >
      {#snippet children(active)}
        {#if active === "login"}
          <form class="stack" onsubmit={doLogin}>
            <h1 class="sr-only">{t("Sign in to {name}", { name: brand.name })}</h1>
            <TextField label={t("E-mail")} type="email" bind:value={email} autocomplete="username" required />
            <SecretField id="login-password" label={t("Master password")} bind:value={password} autocomplete="current-password" required />
            <SecretField
              label={t("Secret Key")}
              bind:value={secretKey}
              autocomplete="off"
              required
              hint={t("It's in your Emergency Kit and starts with PP1-. Or use a setup code from a device where you're signed in.")}
            />
            {#if error}<p class="error-text" role="alert">{error}</p>{/if}
            <Button variant="primary" type="submit" size="lg" full loading={busy}>{t("Sign in")}</Button>
            <div class="alt">
              <button type="button" class="linkish" aria-expanded={setupOpen} onclick={() => (setupOpen = !setupOpen)}>
                {t("Use a setup code from another device")}
              </button>
              <button type="button" class="linkish" onclick={() => setRecovering(true)}>{t("Forgot your master password?")}</button>
            </div>
            {#if setupOpen}
              <div class="setup stack-sm">
                <p class="small muted">{t("setup.explain")}</p>
                {#if scanning}
                  <QrScanner onresult={applySetupCode} oncancel={() => (scanning = false)} />
                {:else}
                  <TextField
                    label={t("Setup code")}
                    bind:value={setupText}
                    mono
                    autocomplete="off"
                    spellcheck={false}
                    placeholder="PPS1-…"
                    error={setupError || undefined}
                  />
                  <div class="row">
                    <Button size="sm" onclick={() => applySetupCode(setupText)} disabled={!setupText.trim()}>{t("Use code")}</Button>
                    {#if canScanQr()}<Button size="sm" variant="ghost" icon="scan" onclick={() => (scanning = true)}>
                        {t("Scan QR code")}
                      </Button>{/if}
                  </div>
                {/if}
              </div>
            {/if}
            <p class="small muted first-time">
              {t("welcome.signinHint")}
              <button type="button" class="linkish inline" onclick={() => (tab = "signup")}>{t("Create an account")}</button>
            </p>
            <p class="small muted">
              <a href="/extension" onclick={link}>{t("Install the browser extension")}</a>
            </p>
          </form>
        {:else}
          <form class="stack" onsubmit={nextStep}>
            <ol class="steps" aria-label={t("Steps")}>
              {#each steps as s, i (s)}
                <li class:done={i + 1 < step} class:now={i + 1 === step} aria-current={i + 1 === step ? "step" : undefined}>
                  <span class="dot">
                    {#if i + 1 < step}<Icon name="check" size={14} />{:else}{i + 1}{/if}
                  </span>{s}
                </li>
              {/each}
            </ol>

            {#if step === 1}
              <h1>{t("Create your account")}</h1>
              {#if setupMode && useBootstrap}
                <div class="explain" role="note">
                  <Icon name="info" size={22} />
                  <div class="stack-sm">
                    <p><strong>{t("Set up this server")}</strong></p>
                    <p>{t("welcome.setupExplain")}</p>
                    <code class="cmd">pnpm --filter @paopass/server run bootstrap</code>
                  </div>
                </div>
              {/if}
              <TextField label={t("E-mail")} type="email" bind:value={email} autocomplete="username" required />
              {#if useBootstrap}
                <SecretField
                  label={t("Setup token")}
                  bind:value={bootstrap}
                  required
                  autocomplete="off"
                  hint={t("Printed by the setup script. Used once, for the first account.")}
                />
              {:else}
                <TextField
                  label={t("Invite code")}
                  bind:value={invite}
                  required
                  autocomplete="off"
                  hint={t("It came in the invite link you received.")}
                />
              {/if}
              <Checkbox label={t("This is the first account on this server")} bind:checked={useBootstrap} />
            {:else if step === 2}
              <h1>{t("Choose a master password")}</h1>
              <p class="muted small">{t("signup.passwordExplain")}</p>
              <MasterPasswordField label={t("Master password")} bind:value={newPassword} bind:breached bind:this={pwField} />
              <SecretField label={t("Confirm master password")} bind:value={confirmPw} autocomplete="new-password" required />
            {:else}
              <h1>{t("One more key, made for you")}</h1>
              <div class="explain">
                <Icon name="key" size={22} />
                <p>{t("signup.secretKeyExplain")}</p>
              </div>
              <Checkbox label={t("Also create a Recovery Kit (recommended)")} hint={t("signup.recoveryHint")} bind:checked={withRecovery} />
            {/if}

            {#if error}<p class="error-text" role="alert">{error}</p>{/if}
            <div class="row nav">
              {#if step > 1}<Button variant="ghost" icon="chevron-left" onclick={() => (step--, (error = ""))}>{t("Back")}</Button>{/if}
              <span class="grow"></span>
              <Button variant="primary" type="submit" size="lg" loading={busy} iconRight={step < 3 ? "chevron-right" : undefined}>
                {step < 3 ? t("Continue") : t("Create account")}
              </Button>
            </div>
          </form>
        {/if}
      {/snippet}
    </Tabs>
  {/if}
</AuthLayout>

<style>
  .head {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  h1 {
    font-size: var(--fs-xl);
  }
  .badge-ico {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .linkish {
    border: 0;
    background: none;
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
    font-size: var(--fs-sm);
    padding: var(--sp-2);
    align-self: center;
  }
  .linkish.inline {
    display: inline;
    padding: 0;
  }
  .first-time {
    margin: 0;
    padding-top: var(--sp-3);
    border-top: 1px solid var(--border);
    text-align: center;
  }
  .cmd {
    display: block;
    font-family: var(--mono);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
    user-select: all;
  }
  .alt {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0 var(--sp-3);
  }
  .setup {
    padding: var(--sp-4);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .steps {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    gap: var(--sp-4);
    font-size: var(--fs-xs);
    color: var(--muted);
    flex-wrap: wrap;
  }
  .steps li {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }
  .steps .now {
    color: var(--text);
    font-weight: 650;
  }
  .dot {
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
    font-weight: 700;
  }
  .now .dot {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  .done .dot {
    background: var(--ok-soft);
    border-color: var(--ok);
    color: var(--ok);
  }
  .explain {
    display: flex;
    gap: var(--sp-3);
    padding: var(--sp-4);
    background: var(--surface-2);
    border-radius: var(--radius);
    font-size: var(--fs-sm);
  }
  .explain :global(.icon) {
    color: var(--accent-text);
    margin-top: 2px;
  }
  .nav {
    margin-top: var(--sp-2);
  }
</style>
