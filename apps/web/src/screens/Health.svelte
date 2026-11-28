<script lang="ts">
  import { findReused, pwnedCount, quickStrength, type DecryptedItem } from "@paopass/core";
  import Avatar from "@paopass/ui/components/Avatar.svelte";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import EmptyState from "@paopass/ui/components/EmptyState.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Spinner from "@paopass/ui/components/Spinner.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { friendlyError } from "../lib/errors.ts";
  import { t, tn } from "../lib/i18n.svelte.ts";
  import { hostOf, safeHref } from "../lib/items.ts";
  import { href, navigate } from "../lib/router.svelte.ts";

  const items = $derived.by(() => {
    void app.rev;
    return (app.session?.items() ?? []).filter((i) => !i.trashed);
  });
  const pwOf = (i: DecryptedItem) => ((i.payload.type === "login" || i.payload.type === "wifi") && i.payload.password) || "";
  const withPw = $derived(items.filter((i) => pwOf(i)));
  const weakIds = $derived(new Set(withPw.filter((i) => quickStrength(pwOf(i)) <= 1).map((i) => i.id)));
  const reusedBy = $derived(new Map(findReused(items).flatMap((g) => g.map((id) => [id, g.length - 1] as const))));
  const no2fa = $derived(
    withPw.filter((i) => i.payload.type === "login" && !i.payload.totp && !(i.payload.fields ?? []).some((f) => f.kind === "totp")).length,
  );

  // Breach check results live in memory only (never stored).
  let breached = $state<Map<string, number> | null>(null);
  let checking = $state(false);
  let checked = $state(0);
  let error = $state("");

  async function check() {
    checking = true;
    error = "";
    checked = 0;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local accumulators, assigned once
    const out = new Map<string, number>();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const cache = new Map<string, number>();
    try {
      for (const i of withPw) {
        const pw = pwOf(i);
        if (!cache.has(pw)) cache.set(pw, await pwnedCount(pw));
        const n = cache.get(pw)!;
        if (n > 0) out.set(i.id, n);
        checked++;
      }
      breached = out;
    } catch (e) {
      error = friendlyError(e);
    } finally {
      checking = false;
    }
  }

  const issues = $derived(
    withPw
      .map((i) => ({ i, weak: weakIds.has(i.id), reused: reusedBy.get(i.id) ?? 0, breached: breached?.get(i.id) ?? 0 }))
      .filter((r) => r.weak || r.reused || r.breached)
      .sort((a, b) => b.breached - a.breached || b.reused - a.reused || Number(b.weak) - Number(a.weak)),
  );
  const score = $derived(withPw.length ? Math.round((100 * (withPw.length - issues.length)) / withPw.length) : 100);
  const tone = $derived(score >= 90 ? "ok" : score >= 60 ? "warn" : "danger");
</script>

<div class="page">
  <div class="page-head">
    <h1 tabindex="-1">{t("Password health")}</h1>
    <p>{t("health.explain")}</p>
  </div>

  {#if !withPw.length}
    <EmptyState
      icon="health"
      title={t("Nothing to check yet")}
      body={t("Once you have logins with passwords, this page points out the ones to change first.")}
    />
  {:else}
    <div class="summary">
      <div class="score {tone}" role="img" aria-label={t("Health score {n} out of 100", { n: score })}>
        <span class="num">{score}</span><span class="of">/100</span>
      </div>
      <div class="stats">
        <div class="stat"><strong>{breached ? breached.size : "—"}</strong><span>{t("Found in breaches")}</span></div>
        <div class="stat"><strong>{weakIds.size}</strong><span>{t("Weak")}</span></div>
        <div class="stat"><strong>{reusedBy.size}</strong><span>{t("Reused")}</span></div>
        <div class="stat"><strong>{no2fa}</strong><span>{t("Without a one-time code")}</span></div>
      </div>
    </div>

    <Section title={t("Known data breaches")} icon="shield" description={t("health.breachExplain")}>
      {#snippet actions()}
        <Button variant={breached ? "secondary" : "primary"} icon={checking ? undefined : "refresh"} loading={checking} onclick={check}>
          {checking ? t("Checked {n} of {total}", { n: checked, total: withPw.length }) : breached ? t("Check again") : t("Check now")}
        </Button>
      {/snippet}
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
      {#if breached && !breached.size}<p class="ok">
          <Icon name="check-circle" size={16} />{t("None of your passwords appear in known breaches.")}
        </p>{/if}
      {#if checking}<p class="muted small row"><Spinner size={14} />{t("Only a 5-character hash prefix leaves this device.")}</p>{/if}
    </Section>

    <Section
      title={issues.length ? tn(issues.length, "{n} password to fix", "{n} passwords to fix") : t("All good")}
      icon={issues.length ? "warning" : "check-circle"}
    >
      {#if !issues.length}
        <p class="ok"><Icon name="check-circle" size={16} />{t("Your passwords are unique and strong.")}</p>
      {:else}
        <ul class="list-plain rows">
          {#each issues as r (r.i.id)}
            {@const site = r.i.payload.type === "login" ? r.i.payload.urls?.find((u) => safeHref(u.url))?.url : undefined}
            <li class="row-item issue">
              <Avatar text={r.i.payload.title} />
              <div class="grow">
                <a
                  class="title"
                  href={href("/items", { id: r.i.id })}
                  onclick={(e) => (e.preventDefault(), navigate(href("/items", { id: r.i.id })))}
                >
                  {r.i.payload.title}
                </a>
                <div class="row badges">
                  {#if r.breached}<Badge tone="danger">{t("In {n} breaches", { n: r.breached.toLocaleString() })}</Badge>{/if}
                  {#if r.reused}<Badge tone="warn">{tn(r.reused, "Same as {n} other", "Same as {n} others")}</Badge>{/if}
                  {#if r.weak}<Badge tone="warn">{t("Weak")}</Badge>{/if}
                </div>
                <p class="muted xsmall">
                  {r.breached ? t("health.whyBreached") : r.reused ? t("health.whyReused") : t("health.whyWeak")}
                </p>
              </div>
              <div class="row acts">
                {#if site}<Button size="sm" icon="external" onclick={() => window.open(safeHref(site), "_blank", "noopener,noreferrer")}>
                    {hostOf(site)}
                  </Button>{/if}
                <Button size="sm" variant="primary" icon="edit" onclick={() => navigate(href("/items", { id: r.i.id, edit: "1" }))}>
                  {t("Change")}
                </Button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </Section>
  {/if}
</div>

<style>
  .summary {
    display: flex;
    gap: var(--sp-5);
    align-items: center;
    flex-wrap: wrap;
    padding: var(--sp-5);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
  }
  .score {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 7rem;
    height: 7rem;
    border-radius: 50%;
    border: 8px solid currentColor;
    line-height: 1;
    flex: none;
  }
  .score.ok {
    color: var(--ok);
  }
  .score.warn {
    color: var(--warn);
  }
  .score.danger {
    color: var(--danger);
  }
  .num {
    font-size: 1.9rem;
    font-weight: 750;
  }
  .of {
    font-size: var(--fs-xs);
    color: var(--muted);
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
    gap: var(--sp-4);
    flex: 1;
  }
  .stat {
    display: flex;
    flex-direction: column;
  }
  .stat strong {
    font-size: var(--fs-xl);
  }
  .stat span {
    font-size: var(--fs-sm);
    color: var(--muted);
  }
  .ok {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
    color: var(--ok);
    font-weight: 560;
  }
  .issue {
    align-items: flex-start;
  }
  .title {
    font-weight: 600;
    color: var(--text);
  }
  .badges {
    margin: var(--sp-1) 0;
  }
  .acts {
    flex-wrap: nowrap;
  }
  @media (max-width: 640px) {
    .issue {
      flex-wrap: wrap;
    }
    .acts {
      width: 100%;
      justify-content: flex-end;
    }
  }
</style>
