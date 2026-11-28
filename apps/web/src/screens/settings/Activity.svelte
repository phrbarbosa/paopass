<script lang="ts">
  import type { ActivityEvent } from "@paopass/core";
  import { type IconName } from "@paopass/ui";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { friendlyError } from "../../lib/errors.ts";
  import { fmtDate, fmtRelative, t, tn } from "../../lib/i18n.svelte.ts";

  const s = app.session!;
  let events = $state<ActivityEvent[] | null>(null);
  let error = $state("");
  let chain = $state<{ ok: boolean; checked: number; brokenAt?: number } | null>(null);
  s.activity({ limit: 200 })
    .then((r) => (events = r))
    .catch((e) => {
      error = friendlyError(e);
      events = [];
    });
  s.verifyActivityChain()
    .then((r) => (chain = r))
    .catch(() => (chain = null));

  const LABELS: Record<string, [string, IconName, "neutral" | "warn" | "danger" | "ok"]> = {
    "account.created": ["Account created", "user", "ok"],
    "login.success": ["Signed in", "unlock", "neutral"],
    "login.failure": ["Failed sign-in attempt", "warning", "danger"],
    "login.2fa_failure": ["Wrong two-factor code", "warning", "danger"],
    "device.new": ["Signed in on a new device", "phone", "warn"],
    "device.revoked": ["Device signed out", "phone", "warn"],
    "session.logout": ["Signed out", "logout", "neutral"],
    "session.revoked_others": ["Other devices signed out", "logout", "warn"],
    "session.refresh_reuse": ["Possible stolen session blocked", "warning", "danger"],
    reauth: ["Master password confirmed", "key", "neutral"],
    "2fa.enabled": ["Two-factor turned on", "shield-check", "ok"],
    "2fa.disabled": ["Two-factor turned off", "shield", "danger"],
    "twofa.recovery_code_used": ["Two-factor recovery code used", "warning", "warn"],
    "webauthn.added": ["Security key added", "fingerprint", "ok"],
    "webauthn.removed": ["Security key removed", "fingerprint", "warn"],
    "recovery.set": ["Recovery Kit created", "help", "ok"],
    "recovery.used": ["Master password reset with the Recovery Kit", "warning", "warn"],
    "password.changed": ["Master password changed", "key", "warn"],
    "ratelimit.hit": ["Too many attempts blocked", "warning", "warn"],
    "vault.created": ["Vault created", "folder", "neutral"],
    "vault.deleted": ["Vault deleted", "trash", "warn"],
    "vault.rotated": ["Vault key replaced", "key", "neutral"],
    "member.added": ["Vault shared", "users", "neutral"],
    "member.removed": ["Removed from a vault", "users", "warn"],
    "send.created": ["Secure link created", "send", "neutral"],
    "alias.created": ["E-mail alias created", "at", "neutral"],
    "alias.deleted": ["E-mail alias deleted", "at", "neutral"],
    "attachment.added": ["File attached", "paperclip", "neutral"],
    "invite.created": ["Invite created", "mail", "neutral"],
    "invite.revoked": ["Invite cancelled", "mail", "neutral"],
    "user.disabled": ["An account was disabled", "users", "warn"],
    "user.enabled": ["An account was enabled", "users", "neutral"],
    "admin.role_changed": ["A role was changed", "users", "warn"],
    "admin.user_deleted": ["An account was deleted", "users", "warn"],
  };

  const label = (e: string) => t(LABELS[e]?.[0] ?? e);
  /** Failed sign-ins are logged at most once per 15 min; the row says how many more were folded in. */
  const suppressed = (detail: string | null): number => {
    try {
      return Number((JSON.parse(detail ?? "{}") as { suppressed?: number }).suppressed ?? 0);
    } catch {
      return 0;
    }
  };
</script>

{#if chain}
  <p class="chain" class:bad={!chain.ok} role="status">
    {#if chain.ok}{tn(chain.checked, "Log integrity verified ({n} event).", "Log integrity verified ({n} events).")}{:else}{t(
        "activity.chainBroken",
      )}{/if}
  </p>
{/if}

<Section
  title={t("Recent activity")}
  icon="activity"
  description={t("Security events on your account. If something looks wrong, sign out the device and change your master password.")}
>
  {#if events === null}
    <Skeleton lines={5} />
  {:else if error}
    <p class="error-text" role="alert">{error}</p>
  {:else if !events.length}
    <p class="muted small">{t("No activity yet.")}</p>
  {:else}
    <ol class="list-plain rows">
      {#each events as e, i (i)}
        {@const meta = LABELS[e.event]}
        <li class="row-item ev">
          <span class="ico {meta?.[2] ?? 'neutral'}"><Icon name={meta?.[1] ?? "info"} size={16} /></span>
          <div class="grow">
            <div class="row">
              <strong>{label(e.event)}</strong>{#if suppressed(e.detail) > 0}<span class="muted small">
                  {tn(suppressed(e.detail), "(+{n} more attempt)", "(+{n} more attempts)")}
                </span>{/if}{#if meta?.[2] === "danger"}<Badge tone="danger">{t("Review")}</Badge>{/if}
            </div>
            <p class="muted xsmall">
              <time datetime={new Date(e.at).toISOString()} title={fmtDate(e.at)}>{fmtRelative(e.at)}</time>
              {#if e.country}
                · {e.country}{/if}{#if e.ip}
                · <span class="mono">{e.ip}</span>{/if}
            </p>
          </div>
        </li>
      {/each}
    </ol>
  {/if}
</Section>

<style>
  .ico {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    background: var(--surface-2);
    flex: none;
  }
  .ico.ok {
    background: var(--ok-soft);
    color: var(--ok);
  }
  .ico.warn {
    background: var(--warn-soft);
    color: var(--warn);
  }
  .ico.danger {
    background: var(--danger-soft);
    color: var(--danger);
  }
  .chain {
    padding: var(--sp-3) var(--sp-4);
    border-radius: var(--radius);
    background: var(--ok-soft);
    font-size: var(--fs-sm);
  }
  .chain.bad {
    background: var(--danger-soft);
  }
  .ev {
    align-items: flex-start;
  }
</style>
