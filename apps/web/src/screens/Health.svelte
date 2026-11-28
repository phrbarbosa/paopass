<script lang="ts">
  import { findReused, pwnedCount, quickStrength } from "@paopass/core";
  import { app } from "../lib/app.svelte.ts";
  import { t } from "../lib/i18n.ts";
  import { TYPE_ICON } from "../lib/types.ts";

  let { onopen }: { onopen: (id: string) => void } = $props();

  const items = $derived.by(() => {
    void app.rev;
    return (app.session?.items() ?? []).filter((i) => !i.trashed);
  });
  const withPw = $derived(items.filter((i) => (i.payload.type === "login" || i.payload.type === "wifi") && i.payload.password));
  const weak = $derived(withPw.filter((i) => quickStrength((i.payload as { password: string }).password) <= 1));
  const reused = $derived(findReused(items));
  const reusedCount = $derived(new Map(reused.flatMap((g) => g.map((id) => [id, g.length] as const))));

  let breached = $state(new Map<string, number>());
  let checking = $state(false);
  let checked = $state(0);
  let error = $state("");

  async function check() {
    checking = true;
    error = "";
    checked = 0;
    // Plain local maps (not component state): the result is assigned once at the end.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const out = new Map<string, number>();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const cache = new Map<string, number>();
    try {
      for (const i of withPw) {
        const pw = (i.payload as { password: string }).password;
        if (!cache.has(pw)) cache.set(pw, await pwnedCount(pw));
        const n = cache.get(pw)!;
        if (n > 0) out.set(i.id, n);
        checked++;
      }
      breached = out;
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      checking = false;
    }
  }

  const rows = $derived(
    withPw
      .map((i) => ({ i, weak: weak.includes(i), reused: reusedCount.get(i.id) ?? 0, breached: breached.get(i.id) ?? 0 }))
      .filter((r) => r.weak || r.reused || r.breached)
      .sort((a, b) => b.breached - a.breached || b.reused - a.reused),
  );
</script>

<h1>{t("Password health")}</h1>
<div class="row wrap">
  <span class="badge danger">{t("Breached")}: {breached.size}</span>
  <span class="badge warn">{t("Reused")}: {reusedCount.size}</span>
  <span class="badge warn">{t("Weak")}: {weak.length}</span>
  <span class="spacer"></span>
  <button class="primary" disabled={checking} onclick={check}>{checking ? `${checked}/${withPw.length}` : t("Check breaches")}</button>
</div>
<p class="muted small">{t("health.explain")}</p>
{#if error}<p class="error">{error}</p>{/if}

<div class="card">
  {#if rows.length === 0}
    <p class="muted" style="margin:0">✓ {t("All good")}</p>
  {:else}
    <table class="table">
      <tbody>
        {#each rows as r (r.i.id)}
          <tr>
            <td><button class="ghost" onclick={() => onopen(r.i.id)}>{TYPE_ICON[r.i.payload.type]} {r.i.payload.title}</button></td>
            <td class="small">
              {#if r.breached}<span class="badge danger">{t("Breached")}</span>
                {t("seen {n} times in breaches", { n: r.breached.toLocaleString() })}<br />{/if}
              {#if r.reused}<span class="badge warn">{t("Reused")}</span> {t("used in {n} items", { n: r.reused })}<br />{/if}
              {#if r.weak}<span class="badge warn">{t("Weak")}</span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</div>
