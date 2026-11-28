<script lang="ts">
  import { ApiError } from "@paopass/core";
  import { showToast } from "@paopass/ui";
  import { withMasterPassword } from "../../lib/reauth.ts";
  import { navigate } from "../../lib/router.svelte.ts";
  import { publicKeyFingerprint } from "@paopass/core";
  import { confirmAction } from "@paopass/ui";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import { app, logoutNow } from "../../lib/app.svelte.ts";
  import { t } from "../../lib/i18n.svelte.ts";

  const s = $derived(app.session!);
  const fingerprint = $derived(
    publicKeyFingerprint(s.userId, s.publicKeys)
      .replace(/(\d{5}) ?/g, "$1 ")
      .trim(),
  );
  const roleLabel = $derived(s.role === "owner" ? t("Owner") : s.role === "admin" ? t("Administrator") : t("Member"));

  async function deleteAccount() {
    const ok = await confirmAction({
      title: t("Delete your account?"),
      message: t("account.deleteWarn"),
      confirmLabel: t("Continue"),
      danger: true,
    });
    if (!ok) return;
    let blocked = "";
    const done = await withMasterPassword(
      { title: t("Delete your account forever"), confirmLabel: t("Delete account"), danger: true },
      async (pw) => {
        try {
          await s.deleteAccount(pw);
          return true;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409)
            blocked = t("You own a vault shared with other people. Remove them or delete the vault first.");
          else if (e instanceof ApiError && e.status === 403) blocked = t("The owner of this server can't delete their own account.");
          else throw e;
          return false;
        }
      },
    );
    if (blocked) showToast(blocked, { kind: "error" });
    if (!done) return;
    app.session = null;
    app.locked = null;
    app.phase = "welcome";
    void navigate("/", { replace: true, force: true });
  }

  async function logout() {
    const ok = await confirmAction({
      title: t("Sign out of this device?"),
      message: t("You'll need your master password and Secret Key to sign in here again."),
      confirmLabel: t("Sign out"),
    });
    if (ok) await logoutNow();
  }
</script>

<Section title={t("Your account")} icon="user">
  <dl class="kv">
    <div>
      <dt>{t("E-mail")}</dt>
      <dd>{s.email}</dd>
    </div>
    <div>
      <dt>{t("Role")}</dt>
      <dd><Badge tone="accent">{roleLabel}</Badge></dd>
    </div>
  </dl>
</Section>

<Section title={t("Safety number")} icon="fingerprint" description={t("fingerprint.explain")}>
  <p class="secret-code" data-testid="my-safety-number">{fingerprint}</p>
</Section>

<Section
  title={t("Delete account")}
  icon="trash"
  tone="danger"
  description={t("Deletes your items, aliases, Sends and attachments from this server. This can't be undone.")}
>
  <div><Button variant="danger-ghost" icon="trash" onclick={deleteAccount}>{t("Delete my account")}</Button></div>
</Section>

<Section title={t("Sign out")} icon="logout" description={t("Removes your account from this browser. Other devices stay signed in.")}>
  <div><Button icon="logout" onclick={logout}>{t("Sign out of this device")}</Button></div>
</Section>

<style>
  .kv {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .kv div {
    display: grid;
    grid-template-columns: 8rem 1fr;
    gap: var(--sp-3);
  }
  dt {
    color: var(--muted);
    font-size: var(--fs-sm);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
