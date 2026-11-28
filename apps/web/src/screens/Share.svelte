<script lang="ts">
  import type { DirectoryUser, ManifestMember } from "@paopass/core";
  import { app, toast } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";

  let { vaultId }: { vaultId: string } = $props();
  const s = $derived(app.session!);
  const vault = $derived.by(() => {
    void app.rev;
    return s.vaults().find((v) => v.id === vaultId);
  });
  const isOwner = $derived(vault?.ownerId === s.userId);

  let members = $state<(ManifestMember & { email: string })[]>([]);
  let people = $state<DirectoryUser[]>([]);
  let pick = $state("");
  let role = $state<"write" | "read">("write");
  let compared = $state(false);
  let busy = $state(false);

  async function load() {
    members = await s.members(vaultId);
    people = (await s.directory(true)).filter((u) => !members.some((m) => m.userId === u.id));
    pick = people[0]?.id ?? "";
    compared = false;
  }
  $effect(() => {
    void vaultId;
    void app.rev;
    load().catch((e) => toast(String(e.message ?? e)));
  });
  const chosen = $derived(people.find((p) => p.id === pick));

  async function act(fn: () => Promise<void>) {
    busy = true;
    try {
      await fn();
      await load();
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      busy = false;
    }
  }
</script>

<h1>{t("Share")} · {vault?.name}</h1>
{#if vault?.kind === "personal"}
  <div class="card"><p style="margin:0">{t("share.personal")}</p></div>
{:else}
  <p class="muted">{t("share.explain")}</p>
  <div class="card">
    <table class="table">
      <tbody>
        {#each members as m (m.userId)}
          <tr>
            <td>{m.email} <span class="badge">{t(m.role)}</span><br /><span class="mono small muted">{m.fingerprint}</span></td>
            <td style="text-align:right;white-space:nowrap">
              {#if isOwner && m.role !== "owner"}
                <select
                  style="width:auto"
                  value={m.role}
                  disabled={busy}
                  onchange={(e) => act(() => s.setMemberRole(vaultId, m.userId, e.currentTarget.value as "write" | "read"))}
                >
                  <option value="write">{t("write")}</option><option value="read">{t("read")}</option>
                </select>
                <button
                  class="danger small"
                  disabled={busy}
                  onclick={() => confirm(t("share.removeWarn", { email: m.email })) && act(() => s.removeMember(vaultId, m.userId))}
                >
                  {t("Remove")}
                </button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>

  {#if isOwner}
    <div class="card stack" style="margin-top:1rem">
      <h2>{t("Add someone")}</h2>
      {#if people.length === 0}
        <p class="muted small" style="margin:0">{t("share.nobody")}</p>
      {:else}
        <div class="row wrap">
          <select bind:value={pick} style="flex:1 1 14rem;width:auto" onchange={() => (compared = false)}>
            {#each people as p (p.id)}<option value={p.id}>{p.email}</option>{/each}
          </select>
          <select bind:value={role} style="width:auto">
            <option value="write">{t("write")}</option><option value="read">{t("read")}</option>
          </select>
        </div>
        {#if chosen}
          <p class="small">{t("share.compare", { email: chosen.email })}</p>
          <div class="secret-key">{chosen.fingerprint}</div>
          <label class="check"><input type="checkbox" bind:checked={compared} /> {t("share.compared")}</label>
          <button
            class="primary"
            disabled={busy || !compared}
            onclick={() => act(() => s.shareVault(vaultId, chosen.id, role, chosen.fingerprint))}
          >
            {t("Share")}
          </button>
        {/if}
      {/if}
    </div>
  {/if}
{/if}
