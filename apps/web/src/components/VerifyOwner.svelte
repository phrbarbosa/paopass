<script lang="ts">
  /**
   * Banner for a shared vault whose owner this device hasn't verified: it can be read, but
   * nothing is saved into it until the person compares the owner's safety number with them.
   */
  import Button from "@paopass/ui/components/Button.svelte";
  import Dialog from "@paopass/ui/components/Dialog.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { attempt, friendlyError } from "../lib/errors.ts";
  import { t } from "../lib/i18n.svelte.ts";
  import SafetyCompare from "./SafetyCompare.svelte";

  let { vaultId }: { vaultId: string } = $props();
  const s = $derived(app.session!);
  // A read-only member can't save there either way: verifying is what lets them trust what they read.
  const readOnly = $derived.by(() => {
    void app.rev;
    return s.vaults().find((v) => v.id === vaultId)?.role === "read";
  });
  let owner = $state<{ email: string; fingerprint: string } | null>(null);
  let error = $state("");
  let open = $state(false);
  let compared = $state(false);
  /** The person said the numbers differ: nothing is confirmed, and they are told what to do. */
  let mismatch = $state(false);
  let busy = $state(false);

  $effect(() => {
    if (compared) mismatch = false;
  });

  $effect(() => {
    const id = vaultId;
    void app.rev;
    s.vaultOwner(id).then(
      (o) => ((owner = o), (error = "")),
      (e) => ((owner = null), (error = friendlyError(e))),
    );
  });

  function start() {
    compared = false;
    mismatch = false;
    open = true;
  }
  function differ() {
    compared = false;
    mismatch = true;
  }
  async function confirm() {
    if (!owner) return;
    busy = true;
    const ok = await attempt(
      () => s.confirmOwner(vaultId, owner!.fingerprint),
      readOnly ? t("owner.verifiedRead") : t("Verified. You can save in this vault now."),
    );
    busy = false;
    if (ok) open = false;
  }
</script>

<div class="unverified" role="status" data-testid="unverified-banner">
  <Icon name="shield" size={16} />
  <p class="grow">
    {readOnly ? t("vault.unverifiedRead", { email: owner?.email ?? "…" }) : t("vault.unverified", { email: owner?.email ?? "…" })}
  </p>
  <Button size="sm" onclick={start} disabled={!owner}>{t("Compare safety numbers")}</Button>
</div>
{#if error}<p class="error-text small" role="alert">{error}</p>{/if}

<Dialog bind:open title={t("Verify {email}", { email: owner?.email ?? "" })}>
  {#if owner}
    <SafetyCompare
      email={owner.email}
      fingerprint={owner.fingerprint}
      label={t("share.compared")}
      testid="owner-safety-number"
      bind:compared
    />
    {#if mismatch}<p class="error-text small mismatch" role="alert">{t("owner.mismatch", { email: owner.email })}</p>{/if}
  {/if}
  {#snippet actions()}
    <Button variant="ghost" onclick={() => (open = false)}>{t("Cancel")}</Button>
    <Button variant="danger-ghost" disabled={!owner} onclick={differ}>{t("They don't match")}</Button>
    <Button variant="primary" icon="check" disabled={!compared} loading={busy} onclick={confirm}>{t("Confirm")}</Button>
  {/snippet}
</Dialog>

<style>
  .unverified {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--radius);
    background: var(--warn-soft);
    font-size: var(--fs-sm);
  }
  .unverified p {
    margin: 0;
  }
  .mismatch {
    margin: var(--sp-3) 0 0;
  }
  @media (max-width: 480px) {
    .unverified {
      flex-wrap: wrap;
    }
  }
</style>
