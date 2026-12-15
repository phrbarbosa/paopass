<script lang="ts">
  import { confirmAction } from "@paopass/ui";
  import Avatar from "@paopass/ui/components/Avatar.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import TextField from "@paopass/ui/components/TextField.svelte";
  import { ApiError } from "@paopass/core";
  import { app, enterVault } from "../../lib/app.svelte.ts";
  import { friendlyError } from "../../lib/errors.ts";
  import { t } from "../../lib/i18n.svelte.ts";
  import AuthLayout from "./AuthLayout.svelte";

  let password = $state("");
  let busy = $state(false);
  let error = $state("");
  let attempts = $state(0);
  // PIN first when this device has one (it needs the server; the master password always works).
  let usePin = $state(!!app.locked?.hasPin);
  let pin = $state("");
  let pinError = $state("");
  /** Why the PIN form was left for the master password (erased, offline…), shown above the field. */
  let pinNote = $state("");

  async function unlockPin(ev?: SubmitEvent) {
    ev?.preventDefault();
    if (!app.locked || busy || !/^\d{6}$/.test(pin)) return;
    busy = true;
    pinError = "";
    try {
      const s = await app.locked.unlockWithPin(pin);
      pin = "";
      enterVault(s);
    } catch (e) {
      pin = "";
      if (e instanceof ApiError && e.code === "pin_wrong") {
        pinError = friendlyError(e);
      } else {
        // Erased, signed out, offline or a mismatched answer: the master password takes over.
        pinNote =
          e instanceof ApiError ? friendlyError(e) : t("Can't reach the server, and the PIN needs it. Unlock with the master password.");
        usePin = false;
      }
    } finally {
      busy = false;
    }
  }
  function pinInput(e: Event) {
    // Read the field itself: the bound value may update after this handler runs.
    pin = (e.currentTarget as HTMLInputElement).value.replace(/\D/g, "").slice(0, 6);
    if (pin.length === 6) void unlockPin();
  }
  const email = app.locked?.email ?? "";
  const reason = $derived(
    app.lockReason === "idle"
      ? t("Locked after a period of inactivity.")
      : app.lockReason === "hidden"
        ? t("Locked because the window was hidden.")
        : app.lockReason === "session"
          ? t("Your session ended. Unlock to sign in again.")
          : t("Your vault is locked."),
  );

  async function unlock(ev: SubmitEvent) {
    ev.preventDefault();
    if (!app.locked) return;
    busy = true;
    error = "";
    try {
      const s = await app.locked.unlock(password);
      password = "";
      enterVault(s);
    } catch {
      attempts++;
      error = attempts >= 3 ? t("Wrong master password. Check Caps Lock and the keyboard layout.") : t("Wrong master password.");
    } finally {
      busy = false;
    }
  }

  async function other() {
    const ok = await confirmAction({
      title: t("Use another account?"),
      message: t("This device forgets {email}. You'll need the master password and Secret Key to sign in again.", { email }),
      confirmLabel: t("Forget this account"),
      danger: true,
    });
    if (!ok) return;
    await app.locked?.forget();
    app.locked = null;
    app.phase = "welcome";
  }
</script>

<AuthLayout>
  {#if usePin}
    <form class="stack" onsubmit={unlockPin} data-testid="pin-unlock">
      <div class="who">
        <Avatar text={email} size={48} />
        <div class="grow">
          <h1>{t("Unlock")}</h1>
          <p class="muted small truncate">{email}</p>
        </div>
      </div>
      <p class="reason" role="status"><Icon name="lock" size={16} />{reason}</p>
      <TextField
        label={t("PIN")}
        bind:value={pin}
        oninput={pinInput}
        type="password"
        inputmode="numeric"
        maxlength={6}
        autocomplete="one-time-code"
        class="pin"
        required
        autofocus
        error={pinError || undefined}
      />
      <Button variant="primary" type="submit" size="lg" full loading={busy} icon="unlock">{t("Unlock")}</Button>
      <div class="alt">
        <button type="button" class="linkish" onclick={() => ((usePin = false), (pinError = ""))}>{t("Use the master password")}</button>
      </div>
    </form>
  {:else}
    <form class="stack" onsubmit={unlock}>
      <div class="who">
        <Avatar text={email} size={48} />
        <div class="grow">
          <h1>{t("Unlock")}</h1>
          <p class="muted small truncate">{email}</p>
        </div>
      </div>
      <p class="reason" role="status"><Icon name="lock" size={16} />{reason}</p>
      {#if pinNote}<p class="small note-warn" role="alert">{pinNote}</p>{/if}
      <SecretField
        label={t("Master password")}
        bind:value={password}
        autocomplete="current-password"
        required
        autofocus
        error={error || undefined}
      />
      <Button variant="primary" type="submit" size="lg" full loading={busy} icon="unlock">{t("Unlock")}</Button>
      <div class="alt">
        <button type="button" class="linkish" onclick={() => ((app.startRecovery = true), (app.phase = "welcome"))}>
          {t("Forgot your master password?")}
        </button>
        <button type="button" class="linkish" onclick={other}>{t("Not you? Use another account")}</button>
        {#if app.locked?.hasPin}
          <button type="button" class="linkish" onclick={() => ((usePin = true), (pinNote = ""))}>{t("Use the PIN")}</button>
        {/if}
      </div>
    </form>
  {/if}
</AuthLayout>

<style>
  .who {
    display: flex;
    gap: var(--sp-3);
    align-items: center;
    min-width: 0;
  }
  h1 {
    font-size: var(--fs-xl);
  }
  .reason {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
    color: var(--muted);
    font-size: var(--fs-sm);
  }
  .alt {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0 var(--sp-3);
  }
  .note-warn {
    margin: 0;
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--radius);
    background: var(--warn-soft);
  }
  :global(.pin input) {
    font-size: var(--fs-xl);
    letter-spacing: 0.5em;
    text-align: center;
  }
  .linkish {
    border: 0;
    background: none;
    color: var(--accent-text);
    text-decoration: underline;
    cursor: pointer;
    font-size: var(--fs-sm);
    padding: var(--sp-2);
    align-self: center;
  }
</style>
