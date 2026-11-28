<script lang="ts">
  import { type IconName } from "@paopass/ui";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import { app } from "../../lib/app.svelte.ts";
  import { friendlyError } from "../../lib/errors.ts";
  import { fmtDate, fmtRelative, t } from "../../lib/i18n.svelte.ts";

  type AuditEvent = { at: number; event: string; ip: string | null; country: string | null; ua: string };
  const s = app.session!;
  let events = $state<AuditEvent[] | null>(null);
  let error = $state("");
  s.api
    .request<{ events: AuditEvent[] }>("GET", "/account/audit")
    .then((r) => (events = r.events))
    .catch((e) => {
      error = friendlyError(e);
      events = [];
    });

  const LABELS: Record<string, [string, IconName, "neutral" | "warn" | "danger" | "ok"]> = {
    "login.success": ["Signed in", "unlock", "neutral"],
    "login.new_device": ["Signed in on a new device", "phone", "warn"],
    "login.failed": ["Failed sign-in attempt", "warning", "danger"],
    "login.2fa_failed": ["Wrong two-factor code", "warning", "danger"],
    logout: ["Signed out", "logout", "neutral"],
    "device.revoked": ["Device signed out", "phone", "warn"],
    "session.refresh_reuse": ["Possible stolen session blocked", "warning", "danger"],
    "twofa.enabled": ["Two-factor turned on", "shield-check", "ok"],
    "twofa.disabled": ["Two-factor turned off", "shield", "danger"],
    "twofa.recovery_code_used": ["Two-factor recovery code used", "warning", "warn"],
    "recovery.set": ["Recovery Kit created", "help", "ok"],
    "recovery.used": ["Master password reset with the Recovery Kit", "warning", "warn"],
    "password.changed": ["Master password changed", "key", "warn"],
    "account.created": ["Account created", "user", "ok"],
    "user.disabled": ["An account was disabled", "users", "warn"],
    "invite.created": ["Invite created", "mail", "neutral"],
    export: ["Data exported", "download", "warn"],
    reauth: ["Master password confirmed", "key", "neutral"],
  };
  const label = (e: string) => t(LABELS[e]?.[0] ?? e);
</script>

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
              <strong>{label(e.event)}</strong>{#if meta?.[2] === "danger"}<Badge tone="danger">{t("Review")}</Badge>{/if}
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
  .ev {
    align-items: flex-start;
  }
</style>
