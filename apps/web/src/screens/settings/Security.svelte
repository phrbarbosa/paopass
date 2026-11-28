<script lang="ts">
  import { confirmAction } from "@paopass/ui";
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
  import brand from "virtual:brand";

  const s = app.session!;

  // ---- devices
  type Device = { id: string; name: string; lastSeenAt: number; createdAt: number; revokedAt: number | null; current: boolean };
  let devices = $state<Device[] | null>(null);
  async function loadDevices() {
    try {
      devices = (await s.api.request<{ devices: Device[] }>("GET", "/account/devices")).devices.filter((d) => !d.revokedAt);
    } catch (e) {
      devices = [];
      devError = friendlyError(e);
    }
  }
  let devError = $state("");
  void loadDevices();
  async function revoke(d: Device) {
    const ok = await confirmAction({
      title: t("Sign out “{name}”?", { name: d.name }),
      message: t("That device must sign in again with the master password and Secret Key."),
      confirmLabel: t("Sign out device"),
      danger: true,
    });
    if (!ok) return;
    await run(() => s.api.request("DELETE", `/account/devices/${d.id}`), t("Device signed out"));
    await loadDevices();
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

<Section title={t("Recovery Kit")} icon="help" description={t("recovery.explain")}>
  {#snippet actions()}
    {#if recEnabled}<Badge tone="ok">{t("Ready")}</Badge>{:else if recEnabled === false}<Badge tone="warn">{t("Not set up")}</Badge>{/if}
  {/snippet}
  {#if newRk}
    <p class="small"><strong>{t("Write this key down or print it now. It won't be shown again.")}</strong></p>
    <p class="secret-code" data-testid="new-recovery-key">{newRk}</p>
    <div class="row">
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
