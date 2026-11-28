<script lang="ts">
  import { generatePassword } from "@paopass/core";
  import type { ConfirmInfo, InlineFillResult, InlineItem, InlineState, SaveAction } from "../../lib/messages.ts";
  import { rpc } from "../../lib/rpc.ts";
  import { errorText, t } from "../../lib/i18n.ts";
  import { TYPE_ICON } from "../../lib/icons.ts";
  import Icon from "../../lib/ui/Icon.svelte";

  let { nextToken }: { nextToken: () => Promise<string> } = $props();

  let token = $state("");
  let st = $state<InlineState | null>(null);
  let error = $state("");
  let busy = $state(false);
  let confirm = $state<{ id: string; info: ConfirmInfo } | null>(null);
  let generated = $state(generatePassword({ length: 20, symbols: true }));
  let root = $state<HTMLElement | null>(null);

  /**
   * Anti-clickjacking, frame side: buttons stay disabled until this frame has been visibly
   * unobstructed for a moment. Chrome's IntersectionObserver v2 (trackVisibility) reports
   * occlusion and opacity/transform effects applied by the embedding page; elsewhere the
   * content script's hit tests are the guard and we only apply the delay.
   */
  let ready = $state(false);
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  function visible(v: boolean) {
    clearTimeout(readyTimer);
    if (!v) ready = false;
    else readyTimer = setTimeout(() => (ready = true), 400);
  }
  $effect(() => {
    if (!root) return;
    const supported = typeof IntersectionObserverEntry !== "undefined" && "isVisible" in IntersectionObserverEntry.prototype;
    if (!supported) {
      visible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) visible((e as IntersectionObserverEntry & { isVisible: boolean }).isVisible);
      },
      { trackVisibility: true, delay: 100, threshold: [0] } as IntersectionObserverInit,
    );
    io.observe(root);
    return () => io.disconnect();
  });

  async function hello() {
    for (let i = 0; i < 3; i++) {
      const tk = await nextToken();
      try {
        st = await rpc<InlineState>({ t: "inline.hello", token: tk });
        token = tk;
        return;
      } catch (e) {
        error = errorText(e);
      }
    }
  }
  void hello();

  // Tell the content script how tall we are.
  let lastHeight = 0;
  $effect(() => {
    if (!root) return;
    const ro = new ResizeObserver(() => {
      const h = Math.ceil(document.documentElement.scrollHeight);
      if (!token || h === lastHeight) return;
      lastHeight = h;
      void rpc({ t: "inline.resize", token, height: h }).catch(() => {});
    });
    ro.observe(root);
    return () => ro.disconnect();
  });
  $effect(() => {
    // Re-send once the token is known (the first measurement may predate it).
    if (token && root) {
      lastHeight = Math.ceil(document.documentElement.scrollHeight);
      void rpc({ t: "inline.resize", token, height: lastHeight }).catch(() => {});
    }
  });

  async function act<T>(fn: () => Promise<T>): Promise<T | undefined> {
    busy = true;
    error = "";
    try {
      return await fn();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  async function choose(it: InlineItem, confirmed = false, e?: Event) {
    if (e && !e.isTrusted) return;
    const r = await act(() => rpc<InlineFillResult>({ t: "inline.fill", token, id: it.id, ...(confirmed ? { confirm: true } : {}) }));
    if (r && !r.filled) confirm = { id: it.id, info: r.confirm };
  }

  function close() {
    void rpc({ t: "inline.close", token }).catch(() => {});
  }

  function save(action: SaveAction, e: Event) {
    if (!e.isTrusted) return;
    void act(() => rpc({ t: "inline.save", token, action }));
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const opts = [...(root?.querySelectorAll<HTMLElement>("[data-opt]") ?? [])];
    if (!opts.length) return;
    e.preventDefault();
    const i = opts.indexOf(document.activeElement as HTMLElement);
    const n = e.key === "ArrowDown" ? (i + 1) % opts.length : (i - 1 + opts.length) % opts.length;
    opts[n]!.focus();
  }

  const emptyText = $derived.by(() => {
    if (!st || st.locked) return "";
    switch (st.kind) {
      case "card":
        return t("inline.noCards");
      case "identity":
        return t("inline.noIdentities");
      case "otp":
        return t("inline.noTotp", { host: st.host });
      default:
        return t("inline.noLogins", { host: st.host });
    }
  });
</script>

<svelte:window
  onkeydown={onKey}
  onfocus={() => {
    const first = root?.querySelector<HTMLElement>("[data-opt]");
    if (first && !root?.contains(document.activeElement)) first.focus();
  }}
/>

<div bind:this={root}>
  {#if !st}
    {#if error}<p class="msg error" role="alert">{error}</p>{/if}
  {:else if st.locked}
    <div class="menu">
      <div class="head"><span class="mark"><Icon name="key" size={12} /></span>{t("inline.locked")}</div>
      <button class="opt" data-opt disabled={!ready || busy} onclick={(e) => e.isTrusted && act(() => rpc({ t: "inline.unlock", token }))}>
        <span class="ticon"><Icon name="lock" /></span><span class="txt">{t("inline.unlock")}</span>
      </button>
    </div>
  {:else if st.kind === "save"}
    <div class="menu" role="dialog" aria-labelledby="save-title">
      <div class="head">
        <span class="mark"><Icon name="key" size={12} /></span>
        <strong id="save-title" style="color:var(--text)">{st.save?.update ? t("inline.updateTitle") : t("inline.saveTitle")}</strong>
        <span class="spacer"></span>
        <button class="icon" aria-label={t("close")} title={t("close")} onclick={(e) => save("dismiss", e)}>
          <Icon name="x" size={14} />
        </button>
      </div>
      {#if st.save}
        <p class="msg"><b>{st.save.host}</b>{st.save.username ? ` · ${st.save.username}` : ""}</p>
        <div class="actions">
          <button class="primary" data-opt disabled={!ready || busy} onclick={(e) => save("save", e)}>
            {st.save.update ? t("update") : t("save")}
          </button>
          <button data-opt disabled={!ready || busy} onclick={(e) => save("never", e)}>{t("never")}</button>
          <button class="ghost" data-opt disabled={!ready || busy} onclick={(e) => save("dismiss", e)}>{t("inline.dismiss")}</button>
        </div>
      {:else}
        <p class="msg muted">{t("err.nothingToSave")}</p>
      {/if}
    </div>
  {:else}
    <div class="menu" role="menu" aria-label={t("inline.menu")}>
      <div class="head"><span class="mark"><Icon name="key" size={12} /></span><span class="ellipsis">{st.host}</span></div>
      {#if confirm}
        <div class="stack" role="alertdialog" aria-labelledby="confirm-text" style="padding:.3rem .5rem .5rem">
          <div class="row warn"><Icon name="alert" /><strong>{t("fill")}?</strong></div>
          <p id="confirm-text" class="small" style="margin:0">
            {confirm.info.reason === "crossSite"
              ? t("confirm.crossSite", { frame: confirm.info.frameHost, top: confirm.info.topHost })
              : t("confirm.insecure", { frame: confirm.info.frameHost })}
          </p>
          <div class="row">
            <button
              class="primary"
              data-opt
              disabled={!ready || busy}
              onclick={(e) => {
                const it = st && !st.locked ? st.items.find((i) => i.id === confirm!.id) : undefined;
                if (it) void choose(it, true, e);
              }}
            >
              {t("confirm.fill")}
            </button>
            <button data-opt onclick={() => (confirm = null)}>{t("cancel")}</button>
          </div>
        </div>
      {:else}
        {#if st.kind === "signup"}
          <div class="row">
            <button
              class="opt"
              role="menuitem"
              data-opt
              disabled={!ready || busy}
              onclick={(e) => e.isTrusted && act(() => rpc({ t: "inline.fillPassword", token, password: generated }))}
            >
              <span class="ticon"><Icon name="wand" /></span>
              <span class="txt"><span>{t("inline.generated")}</span><span class="t2 mono ellipsis">{generated}</span></span>
            </button>
            <button
              class="icon"
              aria-label={t("gen.again")}
              title={t("gen.again")}
              onclick={() => (generated = generatePassword({ length: 20, symbols: true }))}
            >
              <Icon name="refresh" size={14} />
            </button>
          </div>
        {/if}
        {#each st.items as it (it.id)}
          <button class="opt" role="menuitem" data-opt disabled={!ready || busy} onclick={(e) => choose(it, false, e)}>
            <span class="ticon"><Icon name={TYPE_ICON[it.type] ?? "box"} /></span>
            <span class="txt"><span class="ellipsis">{it.title}</span><span class="t2 ellipsis">{it.subtitle}</span></span>
          </button>
        {/each}
        {#if !st.items.length && st.kind !== "signup"}<p class="msg muted">{emptyText}</p>{/if}
        {#if st.email}
          <button
            class="opt"
            role="menuitem"
            data-opt
            disabled={!ready || busy}
            onclick={(e) => e.isTrusted && act(() => rpc({ t: "inline.alias", token }))}
          >
            <span class="ticon"><Icon name="mail" /></span><span class="txt">{t("inline.alias")}</span>
          </button>
        {/if}
      {/if}
      {#if error}<p class="msg error" role="alert">{error}</p>{/if}
    </div>
  {/if}
</div>
