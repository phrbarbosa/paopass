<script lang="ts">
  import { encryptExport, publicKeyFingerprint } from "@paopass/core";
  import QrCode from "../components/QrCode.svelte";
  import CopyField from "../components/CopyField.svelte";
  import { app, toast } from "../lib/app.svelte.ts";
  import { fmtDate, getLang, setLang, t } from "../lib/i18n.ts";

  const s = $derived(app.session!);
  const isAdmin = $derived(s.role === "owner" || s.role === "admin");
  const fingerprint = $derived(publicKeyFingerprint(s.userId, s.publicKeys));

  type Device = { id: string; name: string; lastSeenAt: number; createdAt: number; revokedAt: number | null; current: boolean };
  type AuditEvent = { at: number; event: string; ip: string | null; country: string | null; ua: string };
  type Invite = { id: string; email: string; role: string; expiresAt: number; usedAt: number | null };
  type User = { id: string; email: string; role: string; disabledAt: number | null; lastSeenAt: number | null };

  let devices = $state<Device[]>([]);
  let events = $state<AuditEvent[]>([]);
  let invites = $state<Invite[]>([]);
  let users = $state<User[]>([]);
  let inviteEmail = $state("");
  let inviteRole = $state<"member" | "admin">("member");
  let inviteLink = $state("");
  let error = $state("");

  async function load() {
    try {
      devices = (await s.api.request<{ devices: Device[] }>("GET", "/account/devices")).devices;
      events = (await s.api.request<{ events: AuditEvent[] }>("GET", "/account/audit")).events;
      if (isAdmin) {
        invites = (await s.api.request<{ invites: Invite[] }>("GET", "/admin/invites")).invites;
        users = (await s.api.request<{ users: User[] }>("GET", "/admin/users")).users;
      }
    } catch (e) {
      error = String((e as Error).message ?? e);
    }
  }
  void load();

  async function revoke(d: Device) {
    if (!confirm(`${t("Revoke")} "${d.name}"?`)) return;
    await s.api.request("DELETE", `/account/devices/${d.id}`);
    await load();
  }

  async function createInvite(e: SubmitEvent) {
    e.preventDefault();
    try {
      const r = await s.api.request<{ code: string; email: string }>("POST", "/admin/invites", { email: inviteEmail, role: inviteRole });
      inviteLink = `${location.origin}/#invite=${encodeURIComponent(r.code)}&email=${encodeURIComponent(r.email)}`;
      inviteEmail = "";
      await load();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }

  async function setDisabled(u: User, disabled: boolean) {
    await s.api.request("PUT", `/admin/users/${u.id}`, { disabled });
    await load();
  }

  function setAutoLock(e: Event & { currentTarget: HTMLSelectElement }) {
    app.autoLockMin = Number(e.currentTarget.value);
    try {
      localStorage.setItem("paopass:autolock", String(app.autoLockMin));
    } catch {
      /* ignore */
    }
  }

  // ----- recovery kit -----
  let recEnabled = $state<boolean | null>(null);
  let recPw = $state("");
  let newRk = $state("");
  (async () => (recEnabled = (await s.recoveryStatus()).enabled))().catch(() => {});
  async function createRecovery(e: SubmitEvent) {
    e.preventDefault();
    try {
      newRk = await s.setupRecovery(recPw);
      recPw = "";
      recEnabled = true;
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }

  // ----- two-factor -----
  let tfa = $state<{ enabled: boolean; recoveryCodesLeft?: number } | null>(null);
  let enrol = $state<{ uri: string; secret: string; ticket: string } | null>(null);
  let tfaCode = $state("");
  let tfaPw = $state("");
  let recovery = $state<string[]>([]);
  async function loadTfa() {
    tfa = await s.twoFactorStatus();
  }
  void loadTfa();
  async function confirmTfa(e: SubmitEvent) {
    e.preventDefault();
    try {
      recovery = (await s.confirmTotp(enrol!.ticket, tfaCode)).recoveryCodes;
      enrol = null;
      tfaCode = "";
      await loadTfa();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }
  async function disableTfa(e: SubmitEvent) {
    e.preventDefault();
    try {
      await s.disableTwoFactor(tfaCode, tfaPw);
      tfaCode = tfaPw = "";
      await loadTfa();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }
  function downloadCodes() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`PaoPass recovery codes for ${s.email}\n\n${recovery.join("\n")}\n`], { type: "text/plain" }));
    a.download = "PaoPass-recovery-codes.txt";
    a.click();
  }

  let exportPw = $state("");
  let exporting = $state(false);
  async function doExport(encrypted: boolean) {
    if (!encrypted && !confirm(t("export.plainWarn"))) return;
    exporting = true;
    try {
      const data = s.exportData();
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = encrypted
        ? new Blob([(await encryptExport(data, exportPw)) as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" })
        : new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `paopass-export-${stamp}.${encrypted ? "ppx" : "json"}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      exportPw = "";
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      exporting = false;
    }
  }

  async function logout() {
    if (!confirm(t("Log out of this device") + "?")) return;
    await s.logout();
    app.session = null;
    app.locked = null;
    app.phase = "welcome";
  }
</script>

<h1>{t("Settings")}</h1>
{#if error}<p class="error">{error}</p>{/if}

<section class="card stack">
  <h2>{t("Account")}</h2>
  <dl class="kv">
    <dt>{t("E-mail")}</dt>
    <dd><span class="val">{s.email}</span> <span class="badge">{t(s.role)}</span></dd>
    <dt>{t("Secret Key")}</dt>
    <dd><CopyField value={s.secretKey} secret mono /></dd>
    <dt>{t("Your fingerprint")}</dt>
    <dd><span class="val mono small">{fingerprint}</span></dd>
  </dl>
  <p class="muted small">{t("fingerprint.explain")}</p>
  <div class="row wrap">
    <label class="row small">
      {t("Auto-lock after")}
      <select style="width:auto" value={String(app.autoLockMin)} onchange={setAutoLock}>
        {#each [1, 5, 15, 30, 60, 240] as m (m)}<option value={String(m)}>{m} {t("minutes")}</option>{/each}
      </select>
    </label>
    <label class="row small">
      {t("Language")}
      <select style="width:auto" value={getLang()} onchange={(e) => setLang(e.currentTarget.value)}>
        <option value="en">English</option><option value="pt">Português</option>
      </select>
    </label>
    <span class="spacer"></span>
    <button class="danger" onclick={logout}>{t("Log out of this device")}</button>
  </div>
</section>

<section class="card stack" style="margin-top:1rem">
  <h2>
    {t("Recovery Kit")}
    {#if recEnabled}<span class="badge">{t("Enabled")}</span>{/if}
  </h2>
  <p class="muted small">{t("recovery.explain")}</p>
  {#if newRk}
    <div class="secret-key">{newRk}</div>
    <div class="row">
      <CopyField value={newRk} mono /><span class="spacer"></span><button class="primary" onclick={() => (newRk = "")}>{t("Done")}</button>
    </div>
  {:else}
    <form class="row wrap" onsubmit={createRecovery}>
      <input
        type="password"
        autocomplete="current-password"
        placeholder={t("Master password")}
        required
        bind:value={recPw}
        style="flex:1 1 14rem"
      />
      <button class="primary">{recEnabled ? t("Replace recovery key") : t("Create recovery key")}</button>
    </form>
  {/if}
</section>

<section class="card stack" style="margin-top:1rem">
  <h2>
    {t("Two-factor authentication")}
    {#if tfa?.enabled}<span class="badge">{t("Enabled")}</span>{/if}
  </h2>
  <p class="muted small">{t("2fa.explain")}</p>
  {#if recovery.length}
    <p>{t("2fa.recovery")}</p>
    <pre class="secret-key" style="text-align:left">{recovery.join("\n")}</pre>
    <div class="row">
      <button onclick={downloadCodes}>{t("Download codes")}</button><button class="primary" onclick={() => (recovery = [])}>
        {t("Done")}
      </button>
    </div>
  {:else if enrol}
    <p class="small">{t("2fa.scan")}</p>
    <QrCode value={enrol.uri} label={t("2fa.scan")} />
    <div class="row"><CopyField value={enrol.secret} mono /></div>
    <form class="row" onsubmit={confirmTfa}>
      <input
        class="mono"
        inputmode="numeric"
        autocomplete="one-time-code"
        placeholder="123456"
        required
        bind:value={tfaCode}
        style="width:10rem"
      />
      <button class="primary">{t("Confirm")}</button>
      <button type="button" class="ghost" onclick={() => (enrol = null)}>{t("Cancel")}</button>
    </form>
  {:else if tfa?.enabled}
    <p class="small muted">{tfa.recoveryCodesLeft} {t("recovery codes left")}</p>
    <form class="row wrap" onsubmit={disableTfa}>
      <input class="mono" placeholder={t("Code to disable")} required bind:value={tfaCode} style="width:12rem" />
      <input
        type="password"
        autocomplete="current-password"
        placeholder={t("Master password")}
        required
        bind:value={tfaPw}
        style="width:14rem"
      />
      <button class="danger">{t("Disable")}</button>
    </form>
  {:else if tfa}
    <form
      class="row wrap"
      onsubmit={async (e) => {
        e.preventDefault();
        try {
          enrol = await s.startTotp(tfaPw);
          tfaPw = "";
        } catch (err) {
          toast(String((err as Error).message ?? err));
        }
      }}
    >
      <input
        type="password"
        autocomplete="current-password"
        placeholder={t("Master password")}
        required
        bind:value={tfaPw}
        style="flex:1 1 14rem"
      />
      <button class="primary">{t("Enable")}</button>
    </form>
  {/if}
</section>

<section class="card stack" style="margin-top:1rem">
  <h2>{t("Export")}</h2>
  <p class="muted small">{t("export.explain")}</p>
  <div class="row wrap">
    <input
      type="password"
      autocomplete="new-password"
      placeholder={t("Export password (min. 8)")}
      bind:value={exportPw}
      style="flex:1 1 14rem"
    />
    <button class="primary" disabled={exporting || exportPw.length < 8} onclick={() => doExport(true)}>
      {t("Download encrypted export")}
    </button>
    <button class="ghost small" disabled={exporting} onclick={() => doExport(false)}>{t("Unencrypted JSON")}</button>
  </div>
</section>

<section class="card stack" style="margin-top:1rem">
  <h2>{t("Devices")}</h2>
  <table class="table">
    <tbody>
      {#each devices.filter((d) => !d.revokedAt) as d (d.id)}
        <tr>
          <td>
            {d.name}
            {#if d.current}<span class="badge">{t("This device")}</span>{/if}
          </td>
          <td class="small muted">{t("Last seen")}: {fmtDate(d.lastSeenAt)}</td>
          <td style="text-align:right">
            {#if !d.current}<button class="danger small" onclick={() => revoke(d)}>{t("Revoke")}</button>{/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</section>

{#if isAdmin}
  <section class="card stack" style="margin-top:1rem">
    <h2>{t("Family & invites")}</h2>
    <form class="row wrap" onsubmit={createInvite}>
      <input type="email" required placeholder={t("E-mail")} bind:value={inviteEmail} style="flex:1 1 14rem" />
      <select bind:value={inviteRole} style="width:auto">
        <option value="member">{t("member")}</option>
        {#if s.role === "owner"}<option value="admin">{t("admin")}</option>{/if}
      </select>
      <button class="primary">{t("Create invite")}</button>
    </form>
    {#if inviteLink}
      <p class="small">{t("invite.share")}</p>
      <div class="row"><CopyField value={inviteLink} mono /></div>
    {/if}
    <h3>{t("People")}</h3>
    <table class="table">
      <tbody>
        {#each users as u (u.id)}
          <tr>
            <td>{u.email} <span class="badge">{t(u.role)}</span></td>
            <td class="small muted">{t("Last seen")}: {fmtDate(u.lastSeenAt)}</td>
            <td style="text-align:right">
              {#if u.id !== s.userId && u.role !== "owner"}
                {#if u.disabledAt}<button class="small" onclick={() => setDisabled(u, false)}>{t("Enable")}</button>
                {:else}<button class="danger small" onclick={() => setDisabled(u, true)}>{t("Disable")}</button>{/if}
              {/if}
            </td>
          </tr>
        {/each}
        {#each invites.filter((i) => !i.usedAt && i.expiresAt > Date.now()) as i (i.id)}
          <tr class="muted">
            <td>{i.email} <span class="badge">{t(i.role)}</span></td><td class="small">⏳ {fmtDate(i.expiresAt)}</td><td></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>
{/if}

<section class="card stack" style="margin-top:1rem">
  <h2>{t("Activity")}</h2>
  <table class="table small">
    <tbody>
      {#each events.slice(0, 50) as e, i (i)}
        <tr><td>{fmtDate(e.at)}</td><td class="mono">{e.event}</td><td class="muted">{e.country ?? ""} {e.ip ?? ""}</td></tr>
      {/each}
    </tbody>
  </table>
</section>
