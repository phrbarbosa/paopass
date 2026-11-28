<script lang="ts">
  import { withMasterPassword } from "../lib/reauth.ts";
  import type { DirectoryUser, ManifestMember } from "@paopass/core";
  import { confirmAction } from "@paopass/ui";
  import Avatar from "@paopass/ui/components/Avatar.svelte";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import EmptyState from "@paopass/ui/components/EmptyState.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { friendlyError, run } from "../lib/errors.ts";
  import { t } from "../lib/i18n.svelte.ts";
  import { navigate } from "../lib/router.svelte.ts";

  let { vaultId }: { vaultId: string } = $props();
  const s = $derived(app.session!);
  const vault = $derived.by(() => {
    void app.rev;
    return s.vaults().find((v) => v.id === vaultId);
  });
  const isOwner = $derived(vault?.ownerId === s.userId);
  let members = $state<(ManifestMember & { email: string })[] | null>(null);
  let people = $state<DirectoryUser[]>([]);
  let pick = $state("");
  let role = $state<"write" | "read">("write");
  let compared = $state(false);
  let busy = $state(false);
  let error = $state("");

  // Bumped after every load so selects show the saved value (not a cancelled choice).
  let nonce = $state(0);
  async function load() {
    try {
      members = await s.members(vaultId);
      nonce++;
      people = (await s.directory(true)).filter((u) => !members!.some((m) => m.userId === u.id));
      if (!people.some((p) => p.id === pick)) pick = people[0]?.id ?? "";
      compared = false;
      error = "";
    } catch (e) {
      error = friendlyError(e);
    }
  }
  $effect(() => {
    void vaultId;
    void app.rev;
    void load();
  });
  $effect(() => {
    void pick;
    compared = false;
  });
  const chosen = $derived(people.find((p) => p.id === pick));
  const roleLabel = (r: string) => (r === "owner" ? t("Owner") : r === "write" ? t("Can edit") : t("Can view"));
  const pretty = (fp: string) => fp.replace(/(\d{5}) ?/g, "$1 ").trim();

  async function act(fn: () => Promise<void>, ok: string) {
    busy = true;
    await run(fn, ok);
    await load();
    busy = false;
  }
  async function deleteVault() {
    const ok = await confirmAction({
      title: t("Delete the vault “{name}”?", { name: vault?.name ?? "" }),
      message: t("vault.deleteWarn"),
      confirmLabel: t("Continue"),
      danger: true,
    });
    if (!ok) return;
    const done = await withMasterPassword(
      {
        title: t("Delete “{name}” forever", { name: vault?.name ?? "" }),
        confirmLabel: t("Delete vault"),
        danger: true,
        ok: t("Vault deleted"),
      },
      (pw) => s.deleteVault(vaultId, pw).then(() => true),
    );
    if (done) void navigate("/items", { replace: true });
  }

  async function remove(m: ManifestMember & { email: string }) {
    const ok = await confirmAction({
      title: t("Remove {email}?", { email: m.email }),
      message: t("share.removeWarn", { email: m.email }),
      confirmLabel: t("Remove"),
      danger: true,
    });
    if (ok) await act(() => s.removeMember(vaultId, m.userId), t("Removed. The vault key was replaced."));
  }
</script>

<div class="page">
  <div class="page-head">
    <h1 tabindex="-1">{t("Share “{name}”", { name: vault?.name ?? "" })}</h1>
    <p>{t("share.explain")}</p>
  </div>

  {#if !vault}
    <EmptyState icon="folder" title={t("Vault not found")} />
  {:else if vault.kind === "personal"}
    <EmptyState icon="user" title={t("Your personal vault is just for you")} body={t("share.personal")}>
      <Button variant="primary" onclick={() => navigate("/items")}>{t("Back to items")}</Button>
    </EmptyState>
  {:else}
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
    <Section title={t("People with access")} icon="users">
      {#if members === null}
        <Skeleton />
      {:else}
        <ul class="list-plain rows">
          {#key nonce}
            {#each members as m (m.userId)}
              <li class="row-item member">
                <Avatar text={m.email} />
                <div class="grow">
                  <div class="row">
                    <strong class="truncate">{m.email}</strong>{#if m.userId === s.userId}<Badge>{t("You")}</Badge>{/if}
                  </div>
                  <p class="mono xsmall muted">{pretty(m.fingerprint)}</p>
                </div>
                {#if isOwner && m.role !== "owner"}
                  <Select
                    label={t("Access for {email}", { email: m.email })}
                    hideLabel
                    value={m.role}
                    disabled={busy}
                    options={[
                      { value: "write", label: t("Can edit") },
                      { value: "read", label: t("Can view") },
                    ]}
                    onchange={(v) => act(() => s.setMemberRole(vaultId, m.userId, v as "write" | "read"), t("Access updated"))}
                  />
                  <IconButton icon="trash" label={t("Remove {email}", { email: m.email })} disabled={busy} onclick={() => remove(m)} />
                {:else}
                  <Badge tone={m.role === "owner" ? "accent" : "neutral"}>{roleLabel(m.role)}</Badge>
                {/if}
              </li>
            {/each}
          {/key}
        </ul>
      {/if}
    </Section>

    {#if isOwner}
      <Section title={t("Add someone")} icon="plus">
        {#if !people.length}
          <p class="muted small">{t("share.nobody")}</p>
          <div><Button onclick={() => navigate("/settings/family")}>{t("Invite people")}</Button></div>
        {:else}
          <div class="grid">
            <Select label={t("Person")} bind:value={pick} options={people.map((p) => ({ value: p.id, label: p.email }))} />
            <Select
              label={t("Access")}
              bind:value={role}
              options={[
                { value: "write", label: t("Can edit") },
                { value: "read", label: t("Can view") },
              ]}
            />
          </div>
          {#if chosen}
            <div class="verify">
              <p class="small"><strong>{t("Check it's really them.")}</strong> {t("share.compare", { email: chosen.email })}</p>
              <p class="secret-code" data-testid="safety-number">{pretty(chosen.fingerprint)}</p>
              <Checkbox label={t("share.compared")} bind:checked={compared} />
            </div>
            <div>
              <Button
                variant="primary"
                icon="share"
                loading={busy}
                disabled={!compared}
                onclick={() =>
                  act(() => s.shareVault(vaultId, chosen.id, role, chosen.fingerprint), t("Shared with {email}", { email: chosen.email }))}
              >
                {t("Share")}
              </Button>
            </div>
          {/if}
        {/if}
      </Section>
    {/if}
    {#if isOwner}
      <Section title={t("Delete vault")} icon="trash" tone="danger" description={t("vault.deleteWarn")}>
        <div><Button variant="danger-ghost" icon="trash" onclick={deleteVault}>{t("Delete this vault")}</Button></div>
      </Section>
    {/if}
  {/if}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: var(--sp-3);
  }
  .verify {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .member :global(.field) {
    width: 9rem;
  }
  @media (max-width: 640px) {
    .grid {
      grid-template-columns: 1fr;
    }
    .member {
      flex-wrap: wrap;
    }
  }
</style>
