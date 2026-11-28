<script lang="ts">
  import { generatePassword, type ItemPayload } from "@paopass/core";
  import type { ItemSummary, PendingSave, Status } from "../../lib/messages.ts";
  import { copy, rpc } from "../../lib/rpc.ts";

  const ICON: Record<string, string> = {
    login: "🔑",
    note: "📝",
    card: "💳",
    identity: "🪪",
    sshKey: "🖥️",
    wifi: "📶",
    alias: "✉️",
    custom: "📦",
  };

  let status = $state<Status | null>(null);
  let error = $state("");
  let busy = $state(false);
  let tab = $state<chrome.tabs.Tab | null>(null);
  let items = $state<ItemSummary[]>([]);
  let q = $state("");
  let selected = $state<{ id: string; p: ItemPayload } | null>(null);
  let code = $state<{ code: string; remaining: number } | null>(null);
  let pendingSave = $state<PendingSave | null>(null);
  let flash = $state("");
  // forms
  let server = $state("");
  let email = $state("");
  let password = $state("");
  let secretKey = $state("");
  let tfaCode = $state("");
  const needsCode = $derived(/two-factor/.test(error));

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    busy = true;
    error = "";
    try {
      return await fn();
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }

  async function refresh() {
    status = await rpc<Status>({ t: "status" });
    if (status.state === "unlocked") {
      tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0] ?? null;
      await load();
      if (tab?.id) pendingSave = await rpc<PendingSave | null>({ t: "pendingSave", tabId: tab.id });
    }
  }
  refresh().catch((e) => (error = String(e)));

  async function load() {
    items = await rpc<ItemSummary[]>({ t: "list", tabUrl: tab?.url, q: q || undefined });
  }

  async function open(id: string) {
    const p = await rpc<ItemPayload>({ t: "item", id });
    selected = { id, p };
    code = p.type === "login" && p.totp ? await rpc({ t: "totp", id }) : null;
  }

  async function fill(id: string) {
    if (!tab?.id) return;
    const ok = await run(() => rpc({ t: "fill", id, tabId: tab!.id! }));
    if (ok) window.close();
  }

  async function c(v: string | undefined) {
    if (!v) return;
    await copy(v);
    flash = "Copied — clears in 30 s";
    setTimeout(() => (flash = ""), 2000);
  }

  let timer: ReturnType<typeof setInterval> | undefined;
  $effect(() => {
    clearInterval(timer);
    if (selected && code) timer = setInterval(() => void rpc<typeof code>({ t: "totp", id: selected!.id }).then((c) => (code = c)), 1000);
    return () => clearInterval(timer);
  });

  const matching = $derived(items.filter((i) => i.matches));
  const others = $derived(items.filter((i) => !i.matches));
</script>

{#if !status}
  <div class="pad muted">…</div>
{:else if status.state === "setup"}
  <form
    class="pad stack"
    onsubmit={(e) => {
      e.preventDefault();
      void run(async () => {
        status = await rpc({ t: "setServer", url: server });
      });
    }}
  >
    <h3 style="margin:0">PaoPass</h3>
    <label class="small muted">Server address<input placeholder="https://pass.example.com" required bind:value={server} /></label>
    {#if error}<p class="error">{error}</p>{/if}
    <button class="primary" disabled={busy}>Continue</button>
  </form>
{:else if status.state === "login"}
  <form
    class="pad stack"
    onsubmit={(e) => {
      e.preventDefault();
      void run(async () => {
        status = await rpc({ t: "login", email, password, secretKey, code: tfaCode || undefined });
        password = "";
        tfaCode = "";
        await refresh();
      });
    }}
  >
    <h3 style="margin:0">Log in</h3>
    <span class="small muted">{status.baseUrl}</span>
    <input type="email" placeholder="E-mail" autocomplete="username" required bind:value={email} />
    <input type="password" placeholder="Master password" autocomplete="current-password" required bind:value={password} />
    <input class="mono" placeholder="Secret Key (PP1-…)" autocomplete="off" required bind:value={secretKey} />
    {#if needsCode || tfaCode}
      <input class="mono" placeholder="Two-factor code" inputmode="numeric" autocomplete="one-time-code" bind:value={tfaCode} />
    {/if}
    {#if error}<p class="error">{error}</p>{/if}
    <button class="primary" disabled={busy}>{busy ? "Working…" : "Log in"}</button>
    <button
      type="button"
      class="ghost small"
      onclick={async () => {
        await chrome.storage.local.remove("server");
        await refresh();
      }}
    >
      Change server
    </button>
  </form>
{:else if status.state === "locked"}
  <form
    class="pad stack"
    onsubmit={(e) => {
      e.preventDefault();
      void run(async () => {
        await rpc({ t: "unlock", password });
        password = "";
        await refresh();
      });
    }}
  >
    <h3 style="margin:0">🔒 Locked</h3>
    <span class="small muted">{status.email}</span>
    <!-- svelte-ignore a11y_autofocus -->
    <input type="password" placeholder="Master password" autocomplete="current-password" autofocus required bind:value={password} />
    {#if error}<p class="error">{error}</p>{/if}
    <button class="primary" disabled={busy}>{busy ? "Working…" : "Unlock"}</button>
  </form>
{:else}
  <div class="stack" style="gap:0">
    <header class="row pad" style="padding-bottom:.5rem">
      {#if selected}
        <button class="ghost" onclick={() => (selected = null)}>←</button>
        <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{selected.p.title}</strong>
      {:else}
        <input type="search" placeholder="Search" bind:value={q} oninput={() => load()} />
      {/if}
      <span class="spacer"></span>
      <button
        class="ghost"
        title="Open web vault"
        onclick={() => status && "baseUrl" in status && chrome.tabs.create({ url: status.baseUrl })}
      >
        ↗
      </button>
      <button
        class="ghost"
        title="Lock"
        onclick={async () => {
          await rpc({ t: "lock" });
          await refresh();
        }}
      >
        🔒
      </button>
    </header>

    {#if pendingSave && !selected}
      <div class="pad stack" style="background:var(--accent-soft);padding:.6rem .9rem">
        <span class="small">
          {pendingSave.existingId ? "Update the saved password for" : "Save login for"}
          <b>{new URL(pendingSave.url).hostname}</b>{pendingSave.username ? ` (${pendingSave.username})` : ""}?
        </span>
        <div class="row">
          <button
            class="primary"
            onclick={() =>
              run(async () => {
                await rpc({ t: "savePending", tabId: tab!.id! });
                pendingSave = null;
                await load();
              })}
          >
            {pendingSave.existingId ? "Update" : "Save"}
          </button>
          <button
            onclick={async () => {
              await rpc({ t: "dismissPending", tabId: tab!.id! });
              pendingSave = null;
            }}
          >
            Not now
          </button>
        </div>
      </div>
    {/if}

    {#if error}<p class="error pad" style="padding-top:0">{error}</p>{/if}
    {#if flash}<p class="small pad" style="padding-top:0">{flash}</p>{/if}

    {#if selected}
      <!-- eslint-disable-next-line @typescript-eslint/no-explicit-any -->
      {@const p = selected.p as any}
      <div class="pad stack">
        {#if p.type === "login"}
          {#if p.username || p.email}<div class="row">
              <span class="muted small" style="width:5rem">User</span><span class="spacer">{p.username ?? p.email}</span><button
                onclick={() => c(p.username ?? p.email)}
              >
                Copy
              </button>
            </div>{/if}
          {#if p.password}<div class="row">
              <span class="muted small" style="width:5rem">Password</span><span class="spacer mono">••••••••</span><button
                onclick={() => c(p.password)}
              >
                Copy
              </button>
            </div>{/if}
          {#if code}<div class="row">
              <span class="muted small" style="width:5rem">TOTP</span><span class="spacer mono" style="font-size:1.1rem">
                {code.code} <span class="muted small">{code.remaining}s</span>
              </span><button onclick={() => c(code!.code)}>Copy</button>
            </div>{/if}
          <button class="primary" onclick={() => fill(selected!.id)}>Fill on this page</button>
        {:else if p.type === "card"}
          <div class="row">
            <span class="muted small" style="width:5rem">Number</span><span class="spacer mono">•••• {p.number?.slice(-4)}</span><button
              onclick={() => c(p.number)}
            >
              Copy
            </button>
          </div>
          {#if p.cvv}<div class="row">
              <span class="muted small" style="width:5rem">CVV</span><span class="spacer mono">•••</span><button onclick={() => c(p.cvv)}>
                Copy
              </button>
            </div>{/if}
        {:else if p.type === "alias"}
          <div class="row"><span class="spacer mono">{p.address}</span><button onclick={() => c(p.address)}>Copy</button></div>
        {:else}
          <p class="small muted">Open the web vault to see this item.</p>
        {/if}
        {#if p.note}<p class="small" style="white-space:pre-wrap;margin:0">{p.note}</p>{/if}
      </div>
    {:else}
      <div style="overflow-y:auto;max-height:470px">
        {#if matching.length}
          <div class="small muted" style="padding:.2rem .9rem">This site</div>
          {#each matching as it (it.id)}
            <div class="row" style="padding:.35rem .9rem">
              <button class="ghost row spacer" style="text-align:left;min-width:0" onclick={() => open(it.id)}>
                <span>{ICON[it.type]}</span><span style="min-width:0">
                  <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{it.title}</div>
                  <div class="small muted">{it.subtitle}</div>
                </span>
              </button>
              <button class="primary" onclick={() => fill(it.id)}>Fill</button>
            </div>
          {/each}
        {/if}
        <div class="small muted" style="padding:.4rem .9rem .2rem">{q ? "Results" : "All items"}</div>
        {#each others.slice(0, 200) as it (it.id)}
          <button class="ghost row" style="width:100%;text-align:left;padding:.4rem .9rem" onclick={() => open(it.id)}>
            <span>{ICON[it.type]}</span><span style="min-width:0">
              <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{it.title}{it.favorite ? " ★" : ""}</div>
              <div class="small muted">{it.subtitle}</div>
            </span>
          </button>
        {/each}
      </div>
      <footer class="row pad" style="border-top:1px solid var(--line)">
        <button onclick={() => c(generatePassword({ length: 20, symbols: true }))}>Copy new password</button>
        <button
          title="Create an e-mail alias for this site and copy it"
          onclick={() => run(async () => c(await rpc<string>({ t: "createAlias", tabUrl: tab?.url })))}
        >
          New alias
        </button>
        <span class="spacer"></span>
      </footer>
    {/if}
  </div>
{/if}
