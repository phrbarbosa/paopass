<script lang="ts">
  import type { DeviceInfo, WebauthnCredentialInfo } from "@paopass/core";
  import { confirmAction, showToast } from "@paopass/ui";
  import { register } from "../../lib/webauthn.ts";
  import MasterPasswordField from "../../components/MasterPasswordField.svelte";
  import { revealSetupCode, withMasterPassword } from "../../lib/reauth.ts";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import TextField from "@paopass/ui/components/TextField.svelte";
  import QrCode from "../../components/QrCode.svelte";
  import { app, prefs, setAutoLock, setLockOnHide } from "../../lib/app.svelte.ts";
  import { copy, download } from "../../lib/clipboard.ts";
  import { friendlyError, run } from "../../lib/errors.ts";
  import { fmtRelative, t, tn } from "../../lib/i18n.svelte.ts";
  import { link } from "../../lib/router.svelte.ts";
  import brand from "virtual:brand";

  const s = app.session!;

  // ---- devices
  let devices = $state<DeviceInfo[] | null>(null);
  let devError = $state("");
  async function loadDevices() {
    try {
      devices = (await s.devices()).filter((d) => !d.revokedAt);
    } catch (e) {
      devices = [];
      devError = friendlyError(e);
    }
  }
  void loadDevices();
  async function revoke(d: DeviceInfo) {
    await withMasterPassword(
      {
        title: t("Sign out “{name}”?", { name: d.name }),
        message: t("That device must sign in again with the master password and Secret Key."),
        confirmLabel: t("Sign out device"),
        danger: true,
        ok: t("Device signed out"),
      },
      (pw) => s.revokeDevice(d.id, pw),
    );
    await loadDevices();
  }
  async function revokeOthers() {
    const ok = await confirmAction({
      title: t("Sign out all other devices?"),
      message: t("Every device except this one must sign in again. Use it if you lost a device or suspect someone else is signed in."),
      confirmLabel: t("Sign out others"),
      danger: true,
    });
    if (!ok) return;
    const r = await run(() => s.revokeOtherSessions());
    if (r) showToast(tn(r.revoked, "{n} device signed out", "{n} devices signed out"), { kind: "success" });
    await loadDevices();
  }

  // ---- PIN unlock (per device; the server holds half of the key and erases it after 5 wrong PINs)
  let hasPin = $state(s.hasPin);
  let pin = $state("");
  let pin2 = $state("");
  let pinError = $state("");
  let pinBusy = $state(false);
  let pinEditing = $state(false);
  async function savePin(e: SubmitEvent) {
    e.preventDefault();
    pinError = "";
    if (!/^\d{6}$/.test(pin)) return (pinError = t("The PIN has 6 digits."));
    if (pin !== pin2) return (pinError = t("The PINs don't match."));
    pinBusy = true;
    try {
      const done = await withMasterPassword(
        { title: hasPin ? t("Change the PIN?") : t("Turn on PIN unlock?"), ok: t("PIN unlock is on for this device") },
        (pw) => s.enablePin(pw, pin).then(() => true),
      );
      if (done) {
        pin = pin2 = "";
        pinEditing = false;
      }
    } finally {
      hasPin = s.hasPin;
      pinBusy = false;
    }
  }
  async function removePin() {
    const ok = await confirmAction({
      title: t("Turn off PIN unlock?"),
      message: t("This device will ask for the master password to unlock."),
      confirmLabel: t("Turn off"),
    });
    if (!ok) return;
    await run(() => s.disablePin(), t("PIN unlock is off"));
    hasPin = s.hasPin;
  }

  // ---- add a device (setup code: origin + e-mail + Secret Key, never the password)
  let setup = $state("");
  let setupTimer: ReturnType<typeof setTimeout> | undefined;
  async function showSetup() {
    const code = await revealSetupCode(s);
    if (!code) return;
    setup = code;
    clearTimeout(setupTimer);
    setupTimer = setTimeout(() => (setup = ""), 120_000);
  }

  // ---- master password
  let curPw = $state("");
  let newPw = $state("");
  let newPw2 = $state("");
  let pwBusy = $state(false);
  let pwError = $state("");
  let pwBreached = $state<number | null>(null);
  let pwField = $state<{ checkBreach(): Promise<number> }>();
  async function changePassword(e: SubmitEvent) {
    e.preventDefault();
    pwError = "";
    if (newPw.length < 12) return (pwError = t("Use at least 12 characters."));
    if (newPw !== newPw2) return (pwError = t("The passwords don't match."));
    pwBusy = true;
    try {
      if ((await pwField?.checkBreach()) ?? 0) return;
      await s.changeMasterPassword(curPw, newPw);
      curPw = newPw = newPw2 = "";
      showToast(t("Master password changed. Other devices were signed out."), { kind: "success" });
      await loadDevices();
    } catch (err) {
      pwError = friendlyError(err);
    } finally {
      pwBusy = false;
    }
  }

  // ---- security keys (WebAuthn second factor)
  let keys = $state<WebauthnCredentialInfo[] | null>(null);
  let keyName = $state("");
  const webauthnOk = typeof window.PublicKeyCredential === "function";
  async function loadKeys() {
    keys = await s.webauthnCredentials().catch(() => []);
  }
  void loadKeys();
  async function addKey(e: SubmitEvent) {
    e.preventDefault();
    const name = keyName.trim() || t("Security key");
    const r = await withMasterPassword({ title: t("Add a security key"), ok: t("Security key added") }, (pw) =>
      s.addWebauthnCredential(pw, name, register),
    );
    if (r) keyName = "";
    await loadKeys();
    await loadTfa();
  }
  async function removeKey(k: WebauthnCredentialInfo) {
    await withMasterPassword(
      { title: t("Remove “{name}”?", { name: k.name }), danger: true, confirmLabel: t("Remove"), ok: t("Security key removed") },
      (pw) => s.removeWebauthnCredential(k.id, pw),
    );
    await loadKeys();
  }

  // ---- recovery kit
  let recEnabled = $state<boolean | null>(null);
  let recPw = $state("");
  let newRk = $state("");
  let recBusy = $state(false);
  s.recoveryStatus()
    .then((r) => (recEnabled = r.enabled))
    .catch(() => (recEnabled = false));
  async function createRecovery(e: SubmitEvent) {
    e.preventDefault();
    recBusy = true;
    const rk = await run(() => s.setupRecovery(recPw));
    recBusy = false;
    if (!rk) return;
    newRk = rk;
    recPw = "";
    recEnabled = true;
  }

  // ---- two-factor (TOTP)
  let tfa = $state<{ enabled: boolean; recoveryCodesLeft?: number } | null>(null);
  let enrol = $state<{ uri: string; secret: string; ticket: string } | null>(null);
  let tfaCode = $state("");
  let tfaPw = $state("");
  let recovery = $state<string[]>([]);
  let tfaBusy = $state(false);
  let tfaError = $state("");
  async function loadTfa() {
    tfa = await s.twoFactorStatus().catch(() => ({ enabled: false }));
  }
  void loadTfa();
  async function startTfa(e: SubmitEvent) {
    e.preventDefault();
    tfaBusy = true;
    tfaError = "";
    try {
      enrol = await s.startTotp(tfaPw);
      tfaPw = "";
    } catch (err) {
      tfaError = friendlyError(err);
    } finally {
      tfaBusy = false;
    }
  }
  async function confirmTfa(e: SubmitEvent) {
    e.preventDefault();
    tfaBusy = true;
    tfaError = "";
    try {
      recovery = (await s.confirmTotp(enrol!.ticket, tfaCode.trim())).recoveryCodes;
      enrol = null;
      tfaCode = "";
      await loadTfa();
    } catch (err) {
      tfaError = friendlyError(err);
    } finally {
      tfaBusy = false;
    }
  }
  async function disableTfa(e: SubmitEvent) {
    e.preventDefault();
    const ok = await confirmAction({
      title: t("Turn off two-factor?"),
      message: t("New devices will be able to sign in with only the master password and Secret Key."),
      confirmLabel: t("Turn off"),
      danger: true,
    });
    if (!ok) return;
    tfaBusy = true;
    tfaError = "";
    try {
      await s.disableTwoFactor(tfaCode.trim(), tfaPw);
      tfaCode = tfaPw = "";
      await loadTfa();
    } catch (err) {
      tfaError = friendlyError(err);
    } finally {
      tfaBusy = false;
    }
  }
  function downloadCodes() {
    download(
      `${t("{name} two-factor recovery codes for {email}", { name: brand.name, email: s.email })}\n\n${recovery.join("\n")}\n`,
      `${brand.shortName}-recovery-codes.txt`,
      "text/plain",
    );
  }
</script>

<Section
  title={t("Auto-lock")}
  icon="lock"
  description={t("Locking keeps your vault encrypted on this device; unlocking needs only the master password.")}
>
  <div class="grid">
    <Select
      label={t("Lock after inactivity")}
      value={String(prefs.autoLockMin)}
      onchange={(v) => setAutoLock(Number(v))}
      options={[
        { value: "1", label: t("1 minute") },
        { value: "5", label: t("5 minutes") },
        { value: "15", label: t("15 minutes") },
        { value: "60", label: t("1 hour") },
        { value: "240", label: t("4 hours") },
        { value: "0", label: t("Never (not recommended)") },
      ]}
    />
    <Select
      label={t("Lock when the window is hidden")}
      value={String(prefs.lockOnHideSec)}
      onchange={(v) => setLockOnHide(Number(v))}
      options={[
        { value: "-1", label: t("No") },
        { value: "0", label: t("Immediately") },
        { value: "60", label: t("After 1 minute") },
        { value: "300", label: t("After 5 minutes") },
      ]}
    />
  </div>
</Section>

<Section title={t("Unlock with a PIN")} icon="unlock" description={t("pin.explain")}>
  {#snippet actions()}
    {#if hasPin}<Badge tone="ok">{t("On")}</Badge>{:else}<Badge>{t("Off")}</Badge>{/if}
  {/snippet}
  {#if hasPin && !pinEditing}
    <div class="row">
      <Button icon="edit" onclick={() => (pinEditing = true)}>{t("Change PIN")}</Button>
      <Button variant="ghost" onclick={removePin}>{t("Turn off")}</Button>
    </div>
  {:else}
    <form class="stack" onsubmit={savePin} data-testid="pin-form">
      <p class="small">{t("pin.rules")}</p>
      <div class="grid">
        <SecretField label={t("New PIN")} bind:value={pin} inputmode="numeric" maxlength={6} autocomplete="off" required />
        <SecretField
          label={t("Repeat the PIN")}
          bind:value={pin2}
          inputmode="numeric"
          maxlength={6}
          autocomplete="off"
          required
          error={pinError || undefined}
        />
      </div>
      <div class="row">
        <Button variant="primary" type="submit" loading={pinBusy}>{hasPin ? t("Save new PIN") : t("Turn on PIN unlock")}</Button>
        {#if pinEditing}<Button variant="ghost" onclick={() => ((pinEditing = false), (pin = pin2 = ""), (pinError = ""))}>
            {t("Cancel")}
          </Button>{/if}
      </div>
    </form>
  {/if}
</Section>

<Section title={t("Two-factor sign-in")} icon="shield-check" description={t("2fa.explain")}>
  {#snippet actions()}
    {#if tfa?.enabled}<Badge tone="ok">{t("On")}</Badge>{:else if tfa}<Badge tone="warn">{t("Off")}</Badge>{/if}
  {/snippet}
  {#if tfa === null}
    <Skeleton />
  {:else if recovery.length}
    <p class="small">{t("2fa.recovery")}</p>
    <pre class="secret-code codes" data-testid="recovery-codes">{recovery.join("\n")}</pre>
    <div class="row">
      <Button icon="download" onclick={downloadCodes}>{t("Download codes")}</Button>
      <Button icon="copy" variant="ghost" onclick={() => copy(recovery.join("\n"), t("Recovery codes"))}>{t("Copy")}</Button>
      <Button variant="primary" onclick={() => (recovery = [])}>{t("I saved them")}</Button>
    </div>
  {:else if enrol}
    <ol class="steps small">
      <li>{t("2fa.scan")}</li>
    </ol>
    <div class="enrol">
      <QrCode value={enrol.uri} label={t("QR code to add {name} to your authenticator app", { name: brand.name })} />
      <div class="grow stack-sm">
        <span class="muted xsmall">{t("Can't scan? Type this key:")}</span>
        <p class="secret-code key" data-testid="totp-secret">{enrol.secret}</p>
        <IconButton icon="copy" label={t("Copy key")} onclick={() => copy(enrol?.secret ?? "", t("Key"))} />
      </div>
    </div>
    <form class="row" onsubmit={confirmTfa}>
      <TextField
        label={t("6-digit code from the app")}
        bind:value={tfaCode}
        inputmode="numeric"
        autocomplete="one-time-code"
        mono
        required
        error={tfaError || undefined}
      />
      <Button variant="primary" type="submit" loading={tfaBusy}>{t("Confirm")}</Button>
      <Button variant="ghost" onclick={() => (enrol = null)}>{t("Cancel")}</Button>
    </form>
  {:else if tfa.enabled}
    <p class="small">{tn(tfa.recoveryCodesLeft ?? 0, "{n} recovery code left", "{n} recovery codes left")}</p>
    <form class="stack-sm" onsubmit={disableTfa}>
      <div class="grid">
        <TextField label={t("Current code")} bind:value={tfaCode} inputmode="numeric" autocomplete="one-time-code" mono required />
        <SecretField label={t("Master password")} bind:value={tfaPw} autocomplete="current-password" required />
      </div>
      {#if tfaError}<p class="error-text" role="alert">{tfaError}</p>{/if}
      <div><Button variant="danger-ghost" type="submit" loading={tfaBusy}>{t("Turn off two-factor")}</Button></div>
    </form>
  {:else}
    <form class="row" onsubmit={startTfa}>
      <SecretField
        label={t("Confirm with your master password")}
        bind:value={tfaPw}
        autocomplete="current-password"
        required
        error={tfaError || undefined}
      />
      <Button variant="primary" type="submit" loading={tfaBusy}>{t("Turn on")}</Button>
    </form>
  {/if}
</Section>

<Section title={t("Security keys and passkeys")} icon="fingerprint" description={t("webauthn.explain")}>
  {#if keys === null}
    <Skeleton lines={2} />
  {:else}
    {#if keys.length}
      <ul class="list-plain rows">
        {#each keys as k (k.id)}
          <li class="row-item">
            <div class="grow">
              <strong>{k.name}</strong>
              <p class="muted xsmall">
                {t("Added {when}", { when: fmtRelative(k.createdAt) })}{#if k.lastUsedAt}
                  · {t("last used {when}", { when: fmtRelative(k.lastUsedAt) })}{/if}
              </p>
            </div>
            <IconButton icon="trash" label={t("Remove {name}", { name: k.name })} onclick={() => removeKey(k)} />
          </li>
        {/each}
      </ul>
    {/if}
    {#if webauthnOk}
      <form class="row" onsubmit={addKey}>
        <TextField
          label={t("Name for the key")}
          bind:value={keyName}
          placeholder={t("e.g. YubiKey, phone")}
          maxlength={60}
          autocomplete="off"
        />
        <Button type="submit" icon="plus">{t("Add security key")}</Button>
      </form>
    {:else}
      <p class="muted small">{t("This browser doesn't support security keys.")}</p>
    {/if}
  {/if}
</Section>

<Section
  title={t("Change master password")}
  icon="key"
  description={t("Your data stays as it is; other devices are signed out and will need the new password.")}
>
  <form class="stack" onsubmit={changePassword}>
    <SecretField label={t("Current master password")} bind:value={curPw} autocomplete="current-password" required />
    <MasterPasswordField label={t("New master password")} bind:value={newPw} bind:breached={pwBreached} bind:this={pwField} />
    <SecretField label={t("Confirm the new master password")} bind:value={newPw2} autocomplete="new-password" required />
    {#if pwError}<p class="error-text" role="alert">{pwError}</p>{/if}
    <div><Button variant="primary" type="submit" loading={pwBusy}>{t("Change master password")}</Button></div>
  </form>
</Section>

<Section title={t("Recovery Kit")} icon="help" description={t("recovery.explain")}>
  {#snippet actions()}
    {#if recEnabled}<Badge tone="ok">{t("Ready")}</Badge>{:else if recEnabled === false}<Badge tone="warn">{t("Not set up")}</Badge>{/if}
  {/snippet}
  {#if newRk}
    <p class="small"><strong>{t("Write this key down or print it now. It won't be shown again.")}</strong></p>
    <p class="secret-code" data-testid="new-recovery-key">{newRk}</p>
    <div class="row">
      <Button
        icon="download"
        onclick={() =>
          download(
            `${t("{name} Recovery Kit", { name: brand.name })}\n\n${s.email}\n${location.origin}\n\n${newRk}\n`,
            `${brand.shortName}-Recovery-Kit.txt`,
            "text/plain",
          )}
      >
        {t("Download Recovery Kit")}
      </Button>
      <Button icon="copy" onclick={() => copy(newRk, t("Recovery key"))}>{t("Copy")}</Button>
      <Button variant="primary" onclick={() => (newRk = "")}>{t("I saved it")}</Button>
    </div>
  {:else}
    <form class="row" onsubmit={createRecovery}>
      <SecretField label={t("Confirm with your master password")} bind:value={recPw} autocomplete="current-password" required />
      <Button variant={recEnabled ? "secondary" : "primary"} type="submit" loading={recBusy}>
        {recEnabled ? t("Replace recovery key") : t("Create recovery key")}
      </Button>
    </form>
  {/if}
</Section>

<Section
  title={t("Signed-in devices")}
  icon="phone"
  description={t("Sign out any device you don't recognize, then change your master password.")}
>
  {#if devices === null}
    <Skeleton />
  {:else}
    {#if devError}<p class="error-text" role="alert">{devError}</p>{/if}
    <div class="row">
      <Button icon="qr" onclick={showSetup}>{t("Add a device")}</Button>
      <Button variant="ghost" icon="download" href="/extension" onclick={link}>{t("Install the browser extension")}</Button>
      {#if devices.length > 1}<Button variant="danger-ghost" icon="logout" onclick={revokeOthers}>
          {t("Sign out all other devices")}
        </Button>{/if}
    </div>
    {#if setup}
      <div class="setup">
        <QrCode value={setup} label={t("Setup code as a QR code")} size={176} />
        <div class="grow stack-sm">
          <p class="small">{t("setup.howto")}</p>
          <p class="secret-code code" data-testid="setup-code">{setup}</p>
          <div class="row">
            <Button size="sm" icon="copy" onclick={() => copy(setup, t("Setup code"))}>{t("Copy")}</Button>
            <Button size="sm" variant="ghost" onclick={() => (setup = "")}>{t("Hide")}</Button>
          </div>
          <p class="muted xsmall">{t("Hidden automatically in 2 minutes.")}</p>
        </div>
      </div>
    {/if}
    <ul class="list-plain rows">
      {#each devices as d (d.id)}
        <li class="row-item">
          <div class="grow">
            <div class="row">
              <strong>{d.name}</strong>{#if d.current}<Badge tone="accent">{t("This device")}</Badge>{/if}
            </div>
            <p class="muted xsmall">
              {t("Last active {when}", { when: fmtRelative(d.lastSeenAt) })} · {t("since {when}", { when: fmtRelative(d.createdAt) })}
            </p>
          </div>
          {#if !d.current}<Button size="sm" variant="danger-ghost" onclick={() => revoke(d)}>{t("Sign out")}</Button>{/if}
        </li>
      {/each}
    </ul>
  {/if}
</Section>

<style>
  .setup {
    display: flex;
    gap: var(--sp-4);
    flex-wrap: wrap;
    align-items: flex-start;
    padding: var(--sp-4);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .code {
    font-size: var(--fs-sm);
    word-break: break-all;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: var(--sp-3);
    align-items: start;
  }
  form.row {
    align-items: flex-end;
  }
  form.row > :global(.field) {
    flex: 1 1 14rem;
  }
  .enrol {
    display: flex;
    gap: var(--sp-4);
    flex-wrap: wrap;
    align-items: flex-start;
  }
  .key {
    font-size: var(--fs-md);
    word-break: break-all;
  }
  .codes {
    margin: 0;
    columns: 2;
  }
  .steps {
    margin: 0;
    padding-left: var(--sp-4);
  }
</style>
