<script lang="ts">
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
  type Invite = { id: string; email: string; role: string; expiresAt: number; usedAt: number | null };
  type User = { id: string; email: string; role: string; disabledAt: number | null; lastSeenAt: number | null };
  let invites = $state<Invite[] | null>(null);
  let users = $state<User[] | null>(null);
  let email = $state("");
  let role = $state<"member" | "admin">("member");
  let inviteLink = $state("");
  let busy = $state(false);
  let error = $state("");

  async function load() {
    try {
      invites = (await s.api.request<{ invites: Invite[] }>("GET", "/admin/invites")).invites;
      users = (await s.api.request<{ users: User[] }>("GET", "/admin/users")).users;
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
    const r = await run(() => s.api.request<{ code: string; email: string }>("POST", "/admin/invites", { email, role }));
    busy = false;
    if (!r) return;
    inviteLink = `${location.origin}/#invite=${encodeURIComponent(r.code)}&email=${encodeURIComponent(r.email)}`;
    email = "";
    await load();
  }
  async function setDisabled(u: User, disabled: boolean) {
    if (disabled) {
      const ok = await confirmAction({
        title: t("Disable {email}?", { email: u.email }),
        message: t("All their devices are signed out at once. Shared vaults keep working for everyone else."),
        confirmLabel: t("Disable account"),
        danger: true,
      });
      if (!ok) return;
    }
    await run(() => s.api.request("PUT", `/admin/users/${u.id}`, { disabled }), disabled ? t("Account disabled") : t("Account enabled"));
    await load();
  }
  const roleLabel = (r: string) => (r === "owner" ? t("Owner") : r === "admin" ? t("Administrator") : t("Member"));
</script>

<Section title={t("Invite someone")} icon="mail" description={t("invite.explain")}>
  {#if inviteLink}
    <p class="small">{t("invite.share")}</p>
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
            <Button size="sm" variant={u.disabledAt ? "secondary" : "danger-ghost"} onclick={() => setDisabled(u, !u.disabledAt)}>
              {u.disabledAt ? t("Enable") : t("Disable")}
            </Button>
          {/if}
        </li>
      {/each}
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
          <IconButton icon="info" label={t("The link is only shown when created. Create a new invite if it was lost.")} />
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
