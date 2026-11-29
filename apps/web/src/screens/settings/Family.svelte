<script lang="ts">
  import { publicKeyFingerprint, type AdminInvite, type AdminUser } from "@paopass/core";
  import { withMasterPassword } from "../../lib/reauth.ts";
  import { confirmAction } from "@paopass/ui";
  import Avatar from "@paopass/ui/components/Avatar.svelte";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import TextField from "@paopass/ui/components/TextField.svelte";
  import QrCode from "../../components/QrCode.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { copy } from "../../lib/clipboard.ts";
  import { friendlyError, run } from "../../lib/errors.ts";
  import { fmtRelative, t } from "../../lib/i18n.svelte.ts";

  const s = $derived(app.session!);
  type Invite = AdminInvite;
  type User = AdminUser;
  let invites = $state<Invite[] | null>(null);
  let users = $state<User[] | null>(null);
  const isOwner = $derived(s.role === "owner");
  let email = $state("");
  let role = $state<"member" | "admin">("member");
  let inviteLink = $state("");
  let invitedEmail = $state("");
  let busy = $state(false);
  let error = $state("");

  // Bumped after every load so selects show the saved value (not a cancelled choice).
  let nonce = $state(0);
  async function load() {
    try {
      invites = await s.adminInvites();
      users = await s.adminUsers();
      nonce++;
    } catch (e) {
      error = friendlyError(e);
      invites ??= [];
      users ??= [];
    }
  }
  void load();

  async function invite(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    const r = await withMasterPassword({ title: t("Create invite for {email}?", { email }) }, (pw) => s.createInvite(email, role, pw));
    busy = false;
    if (!r) return;
    // The link also carries my safety number: it travels outside the server (chat, e-mail), so the
    // new member's device can confirm me at sign-up without the server choosing what they compare.
    const fp = publicKeyFingerprint(s.userId, s.publicKeys).replace(/\s/g, "");
    inviteLink = `${location.origin}/#invite=${encodeURIComponent(r.code)}&email=${encodeURIComponent(r.email)}&fp=${fp}`;
    invitedEmail = r.email;
    email = "";
    await load();
  }
  async function setDisabled(u: User, disabled: boolean) {
    await withMasterPassword(
      {
        title: disabled ? t("Disable {email}?", { email: u.email }) : t("Enable {email}?", { email: u.email }),
        message: disabled ? t("All their devices are signed out at once. Shared vaults keep working for everyone else.") : undefined,
        confirmLabel: disabled ? t("Disable account") : t("Enable"),
        danger: disabled,
        ok: disabled ? t("Account disabled") : t("Account enabled"),
      },
      (pw) => s.setUserDisabled(u.id, disabled, pw),
    );
    await load();
  }
  async function setRole(u: User, role: string) {
    await withMasterPassword({ title: t("Change the role of {email}?", { email: u.email }), ok: t("Role updated") }, (pw) =>
      s.setUserRole(u.id, role as "admin" | "member", pw),
    );
    await load();
  }
  async function removeUser(u: User) {
    const ok = await confirmAction({
      title: t("Delete the account of {email}?", { email: u.email }),
      message: t("admin.deleteWarn"),
      confirmLabel: t("Continue"),
      danger: true,
    });
    if (!ok) return;
    await withMasterPassword(
      { title: t("Delete {email} forever", { email: u.email }), confirmLabel: t("Delete account"), danger: true, ok: t("Account deleted") },
      (pw) => s.deleteUser(u.id, pw),
    );
    await load();
  }
  async function cancelInvite(i: Invite) {
    await run(() => s.revokeInvite(i.id), t("Invite cancelled"));
    await load();
  }
  const roleLabel = (r: string) => (r === "owner" ? t("Owner") : r === "admin" ? t("Administrator") : t("Member"));
</script>

<Section title={t("Invite someone")} icon="mail" description={t("invite.explain")}>
  {#if inviteLink}
    <p class="small">{t("invite.share")}</p>
    <p class="small muted" data-testid="invite-mail-hint">{t("invite.mailHint", { email: invitedEmail })}</p>
    <div class="link">
      <p class="secret-code url" data-testid="invite-link">{inviteLink}</p>
      <QrCode value={inviteLink} label={t("QR code of the invite link")} size={120} />
    </div>
    <div class="row">
      <Button variant="primary" icon="copy" onclick={() => copy(inviteLink, t("Invite link"))}>{t("Copy link")}</Button>
      <Button variant="ghost" onclick={() => (inviteLink = "")}>{t("Invite another person")}</Button>
    </div>
  {:else}
    <form class="row" onsubmit={invite}>
      <TextField label={t("Their e-mail")} type="email" bind:value={email} required autocomplete="off" />
      <Select
        label={t("Role")}
        bind:value={role}
        options={[
          { value: "member", label: t("Member") },
          { value: "admin", label: t("Administrator") },
        ]}
      />
      <Button variant="primary" type="submit" icon="plus" loading={busy}>{t("Create invite")}</Button>
    </form>
  {/if}
</Section>

{#if error}<p class="error-text" role="alert">{error}</p>{/if}

<Section title={t("People on this server")} icon="users">
  {#if users === null}
    <Skeleton />
  {:else}
    <ul class="list-plain rows">
      {#key nonce}
        {#each users as u (u.id)}
          <li class="row-item">
            <Avatar text={u.email} />
            <div class="grow">
              <div class="row">
                <strong class="truncate">{u.email}</strong><Badge>{roleLabel(u.role)}</Badge>{#if u.disabledAt}<Badge tone="danger">
                    {t("Disabled")}
                  </Badge>{/if}
              </div>
              <p class="muted xsmall">{t("Last active {when}", { when: fmtRelative(u.lastSeenAt) })}</p>
            </div>
            {#if u.id !== s.userId && u.role !== "owner"}
              {#if isOwner}
                <Select
                  label={t("Role of {email}", { email: u.email })}
                  hideLabel
                  value={u.role}
                  options={[
                    { value: "member", label: t("Member") },
                    { value: "admin", label: t("Administrator") },
                  ]}
                  onchange={(v) => setRole(u, v)}
                />
              {/if}
              <Button size="sm" variant={u.disabledAt ? "secondary" : "danger-ghost"} onclick={() => setDisabled(u, !u.disabledAt)}>
                {u.disabledAt ? t("Enable") : t("Disable")}
              </Button>
              <IconButton icon="trash" label={t("Delete the account of {email}", { email: u.email })} onclick={() => removeUser(u)} />
            {/if}
          </li>
        {/each}
      {/key}
    </ul>
  {/if}
</Section>

<Section title={t("Pending invites")} icon="clock">
  {#if invites === null}
    <Skeleton lines={2} />
  {:else if !invites.filter((i) => !i.usedAt).length}
    <p class="muted small">{t("No pending invites.")}</p>
  {:else}
    <ul class="list-plain rows">
      {#each invites.filter((i) => !i.usedAt) as i (i.id)}
        <li class="row-item">
          <span class="grow truncate">{i.email}</span>
          <Badge>{roleLabel(i.role)}</Badge>
          <span class="muted xsmall">{t("expires {when}", { when: fmtRelative(i.expiresAt) })}</span>
          {#if isOwner || i.role !== "admin"}
            <IconButton icon="x" label={t("Cancel the invite for {email}", { email: i.email })} onclick={() => cancelInvite(i)} />
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</Section>

<style>
  form.row {
    align-items: flex-end;
  }
  form.row > :global(.field:first-child) {
    flex: 1 1 16rem;
  }
  .link {
    display: flex;
    gap: var(--sp-4);
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .url {
    flex: 1 1 16rem;
    font-size: var(--fs-sm);
    word-break: break-all;
  }
</style>
