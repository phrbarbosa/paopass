<script lang="ts">
  import { fromB64u, openSend, sendAuth, type SendPayload } from "@paopass/core";
  import CopyField from "../components/CopyField.svelte";
  import { t } from "../lib/i18n.ts";

  const [id = "", key = ""] = location.hash.slice(1).split(".");
  let phase = $state<"loading" | "ready" | "gone" | "shown" | "bad">(id && key ? "loading" : "bad");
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

  if (id && key) {
    void post("/info", {}).then(async (r) => {
      if (!r.ok) return (phase = "gone");
      salt = (await r.json()).passwordSalt;
      phase = "ready";
    });
  }

  async function reveal(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      const auth = await sendAuth(fromB64u(key), password || undefined, salt ? fromB64u(salt) : undefined);
      const r = await post("/open", { auth });
      if (r.status === 401) return (error = t("Wrong password"));
      if (!r.ok) return (phase = "gone");
      const body = await r.json();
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

<div class="center-screen">
  <div class="auth" style="max-width:560px">
    <div class="logo"><img src="/icon.svg" alt="" /> PaoPass Send</div>
    <div class="card stack">
      {#if phase === "loading"}
        <p class="muted">{t("Working…")}</p>
      {:else if phase === "bad"}
        <p>{t("This link is incomplete.")}</p>
      {:else if phase === "gone"}
        <h2>{t("This link has expired or was already used.")}</h2>
      {:else if phase === "ready"}
        <form class="stack" onsubmit={reveal}>
          <p>{t("send.reveal")}</p>
          {#if salt}<label class="field"><span>{t("Password")}</span><input type="password" required bind:value={password} /></label>{/if}
          {#if error}<p class="error">{error}</p>{/if}
          <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Reveal")}</button>
        </form>
      {:else if payload}
        {#if payload.title}<h2>{payload.title}</h2>{/if}
        <pre style="white-space:pre-wrap;overflow-wrap:anywhere;margin:0" class="secret-key">{payload.text}</pre>
        <div class="row"><CopyField value={payload.text} /></div>
        <p class="muted small">{remaining > 0 ? t("{n} views left", { n: remaining }) : t("This was the last view.")}</p>
      {/if}
    </div>
  </div>
</div>
