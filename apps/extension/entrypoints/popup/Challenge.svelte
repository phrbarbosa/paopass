<script lang="ts">
  // Bot check (Cloudflare Turnstile) framed from the server's challenge page, a web origin of its
  // own: no remote script ever runs in the extension. The background already checked that the
  // origin belongs to the server's registrable domain (lib/challenge.ts).
  import { challengeUrl, readChallengeMessage } from "@paopass/core";
  import { currentLang, t } from "../../lib/i18n.ts";

  let { origin, action, onresult, oncancel }: { origin: string; action: string; onresult: (token: string) => void; oncancel: () => void } =
    $props();

  let frame = $state<HTMLIFrameElement>();
  let failed = $state(false);
  let attempt = $state(0);
  let done = false;
  const host = $derived(new URL(origin).host);
  const src = $derived(
    challengeUrl({
      origin,
      action,
      parent: location.origin,
      theme: document.documentElement.dataset.mode === "dark" ? "dark" : "light",
      lang: currentLang() === "pt-BR" ? "pt" : "en",
    }) + (attempt ? `#${attempt}` : ""),
  );

  $effect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = readChallengeMessage(e, origin, frame?.contentWindow);
      if (!m || done) return;
      if (m.kind === "token") {
        done = true;
        onresult(m.token);
      } else if (m.kind === "error") failed = true;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });

  function cancel() {
    if (done) return;
    done = true;
    oncancel();
  }
</script>

<section class="pad stack" aria-labelledby="challenge-title">
  <h1 id="challenge-title">{t("challenge.title")}</h1>
  <p class="small muted" style="margin:0">{t("challenge.hint", { host })}</p>
  {#key src}
    <iframe
      bind:this={frame}
      {src}
      title={t("challenge.frame")}
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerpolicy="no-referrer"
      width="320"
      height="120"
    ></iframe>
  {/key}
  {#if failed}<p class="error" role="alert">{t("challenge.failed")}</p>{/if}
  {#if failed}<button
      type="button"
      onclick={() => {
        failed = false;
        attempt++;
      }}
    >
      {t("retry")}
    </button>{/if}
  <!-- svelte-ignore a11y_autofocus -->
  <button type="button" class="ghost small" autofocus onclick={cancel}>{t("cancel")}</button>
</section>

<style>
  iframe {
    display: block;
    width: 100%;
    max-width: 320px;
    height: 120px;
    margin: 0 auto;
    border: 0;
  }
</style>
