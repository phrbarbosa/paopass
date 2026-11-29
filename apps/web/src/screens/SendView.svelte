<script lang="ts">
  // Public page for a Send link: /send#<id>.<key>. The key never leaves the browser.
  import { Api, ApiError, fromB64u, openSend, sendAuth, type SendPayload } from "@paopass/core";
  import Button from "@paopass/ui/components/Button.svelte";
  import Icon from "@paopass/ui/components/Icon.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Spinner from "@paopass/ui/components/Spinner.svelte";
  import AuthLayout from "./auth/AuthLayout.svelte";
  import { ChallengeCancelled, ChallengeUnavailable, solveChallenge } from "../lib/challenge.svelte.ts";
  import { copy } from "../lib/clipboard.ts";
  import { friendlyError } from "../lib/errors.ts";
  import { t, tn } from "../lib/i18n.svelte.ts";

  const [id = "", key = ""] = location.hash.slice(1).split(".");
  let phase = $state<"loading" | "ready" | "gone" | "shown" | "bad" | "offline">(id && key ? "loading" : "bad");
  let salt = $state<string | null>(null);
  let password = $state("");
  let error = $state("");
  let busy = $state(false);
  let payload = $state<SendPayload | null>(null);
  let remaining = $state(0);

  const post = (path: string, body: unknown) =>
    fetch(`/api/v1/public/sends/${encodeURIComponent(id)}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  async function info() {
    phase = "loading";
    try {
      const r = await post("/info", {});
      if (!r.ok) {
        phase = "gone";
        return;
      }
      salt = ((await r.json()) as { passwordSalt: string | null }).passwordSalt;
      phase = "ready";
    } catch {
      phase = "offline";
    }
  }
  if (id && key) void info();

  // Opening counts a view, so the server may ask for a bot check first (same dialog as sign-in).
  const api = new Api({ baseUrl: `${location.origin}/api/v1`, challenge: solveChallenge });

  async function reveal(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      const auth = await sendAuth(fromB64u(key), password || undefined, salt ? fromB64u(salt) : undefined);
      let body: { ciphertext: string; remainingViews: number };
      try {
        body = await api.public("POST", `/public/sends/${encodeURIComponent(id)}/open`, { auth });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) error = t("Wrong password.");
        else if (err instanceof ApiError && err.status === 429) error = t("Too many attempts. Wait a few minutes and try again.");
        else if (
          err instanceof ChallengeCancelled ||
          err instanceof ChallengeUnavailable ||
          (err instanceof ApiError && err.code.startsWith("challenge_"))
        )
          error = friendlyError(err);
        else if (err instanceof ApiError) phase = "gone";
        else throw err;
        return;
      }
      payload = await openSend(id, key, body.ciphertext, password || undefined, salt ?? undefined);
      remaining = body.remainingViews;
      phase = "shown";
      history.replaceState(null, "", "/send");
    } catch {
      error = t("This link is damaged or the password is wrong.");
    } finally {
      busy = false;
    }
  }
</script>

<AuthLayout>
  {#if phase === "loading"}
    <div class="center" role="status"><Spinner size={28} label={t("Loading…")} /></div>
  {:else if phase === "bad"}
    <h1>{t("This link is incomplete")}</h1>
    <p class="muted">{t("Ask the person who sent it to copy the whole link again.")}</p>
  {:else if phase === "gone"}
    <div class="stack">
      <span class="ico warn"><Icon name="clock" size={22} /></span>
      <h1>{t("This link expired or was already used")}</h1>
      <p class="muted">{t("Ask the sender for a new one.")}</p>
    </div>
  {:else if phase === "offline"}
    <div class="stack">
      <h1>{t("Can't reach the server")}</h1>
      <Button onclick={info}>{t("Try again")}</Button>
    </div>
  {:else if phase === "ready"}
    <form class="stack" onsubmit={reveal}>
      <span class="ico"><Icon name="send" size={22} /></span>
      <h1>{t("Someone shared something with you")}</h1>
      <p class="muted small">{t("send.reveal")}</p>
      {#if salt}<SecretField
          label={t("Password")}
          bind:value={password}
          required
          autocomplete="off"
          hint={t("The sender gave it to you separately.")}
        />{/if}
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
      <Button variant="primary" size="lg" type="submit" loading={busy} icon="eye">{t("Reveal")}</Button>
    </form>
  {:else if payload}
    <div class="stack">
      {#if payload.title}<h1>{payload.title}</h1>{:else}<h1>{t("Shared with you")}</h1>{/if}
      <pre class="secret-code content">{payload.text}</pre>
      <Button icon="copy" onclick={() => copy(payload?.text ?? "", t("Text"))}>{t("Copy")}</Button>
      <p class="muted small" role="status">
        {remaining > 0
          ? tn(remaining, "It can be opened {n} more time.", "It can be opened {n} more times.")
          : t("This was the last view.")}
      </p>
    </div>
  {/if}
</AuthLayout>

<style>
  .center {
    display: grid;
    place-items: center;
    min-height: 8rem;
  }
  h1 {
    font-size: var(--fs-xl);
  }
  .ico {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .ico.warn {
    background: var(--warn-soft);
    color: var(--warn);
  }
  .content {
    white-space: pre-wrap;
    margin: 0;
    font-size: var(--fs-md);
  }
</style>
