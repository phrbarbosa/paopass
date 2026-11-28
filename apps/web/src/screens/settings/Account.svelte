<script lang="ts">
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
