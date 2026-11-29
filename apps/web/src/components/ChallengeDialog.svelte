<script lang="ts">
  // The bot check (Cloudflare Turnstile), framed from the instance's challenge page: a separate
  // origin, so Turnstile's script never runs next to the master password.
  import Button from "@paopass/ui/components/Button.svelte";
  import Dialog from "@paopass/ui/components/Dialog.svelte";
  import { challengeUrl, readChallengeMessage } from "@paopass/core";
  import { i18n, t } from "../lib/i18n.svelte.ts";
  import { theme } from "../lib/theme.svelte.ts";

  let { origin, action, onresult, oncancel }: { origin: string; action: string; onresult: (token: string) => void; oncancel: () => void } =
    $props();

  let open = $state(true);
  let frame = $state<HTMLIFrameElement>();
  let failed = $state(false);
  let attempt = $state(0);
  const dark =
    theme.mode === "dark" ||
    (theme.mode === "system" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);
  const src = $derived(
    challengeUrl({ origin, action, parent: location.origin, theme: dark ? "dark" : "light", lang: i18n.lang }) +
      (attempt ? `#${attempt}` : ""),
  );
  const host = $derived(new URL(origin).host);
  let done = false;

  $effect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = readChallengeMessage(e, origin, frame?.contentWindow);
      if (!m || done) return;
      if (m.kind === "token") {
        done = true;
        open = false;
        onresult(m.token);
      } else if (m.kind === "error") failed = true;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });

  function cancel() {
    if (done) return;
    done = true;
    open = false;
    oncancel();
  }

  function retry() {
    failed = false;
    attempt++;
  }
</script>

<Dialog bind:open title={t("Security check")} description={t("challenge.explain", { host })} size="sm" onclose={cancel}>
  {#key src}
    <iframe
      bind:this={frame}
      {src}
      title={t("Security check (Cloudflare Turnstile)")}
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerpolicy="no-referrer"
      width="320"
      height="120"
    ></iframe>
  {/key}
  {#if failed}<p class="error-text" role="alert">{t("The check didn't work. Try again, or cancel and try later.")}</p>{/if}
  {#snippet actions()}
    {#if failed}<Button onclick={retry}>{t("Try again")}</Button>{/if}
    <Button variant="ghost" onclick={cancel}>{t("Cancel")}</Button>
  {/snippet}
</Dialog>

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
