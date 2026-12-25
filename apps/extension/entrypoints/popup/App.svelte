<script lang="ts">
  import {
    generatePassphrase,
    generatePassword,
    passphraseEntropy,
    passwordEntropy,
    registrableDomain,
    type ItemPayload,
  } from "@paopass/core";
  import { BAKED_SERVER } from "../../lib/baked.ts";
  import { readSetupCode } from "../../lib/setup-code.ts";
  import type {
    CodeEntry,
    ConfirmInfo,
    FillResult,
    ItemSummary,
    LinkResult,
    LoginDraft,
    LoginResult,
    PendingSave,
    PinResult,
    SyncState,
    SharedVault,
    Status,
    VaultOwner,
  } from "../../lib/messages.ts";
  import type { LinkAsk } from "../../lib/policy.ts";
  import { groupSafetyNumber } from "../../lib/shared-vaults.ts";
  import { copy, rpc } from "../../lib/rpc.ts";
  import { currentLang, errorText, t, type Key } from "../../lib/i18n.ts";
  import { TYPE_ICON } from "../../lib/icons.ts";
  import { displayUsername } from "../../lib/instance.ts";
  import { AUTOLOCK, DEFAULT_SETTINGS, LANGS, MODES, START_VIEWS, THEMES, type Settings } from "../../lib/settings.ts";
  import Icon from "../../lib/ui/Icon.svelte";
  import Challenge from "./Challenge.svelte";

  type View = "list" | "codes" | "detail" | "edit" | "generator" | "settings" | "shared";
  /** The two top-level tabs: logins, or the authenticator (one-time codes). */
  type Home = "list" | "codes";

  let lang = $state(currentLang());
  let status = $state<Status | null>(null);
  let error = $state("");
  /** The i18n key of the last error (when it was one), for what to offer next to it. */
  let errorKey = $state("");
  let busy = $state(false);
  let flash = $state("");
  let tab = $state<chrome.tabs.Tab | null>(null);
  let items = $state<ItemSummary[]>([]);
  let q = $state("");
  let view = $state<View>("list");
  let home = $state<Home>("list");
  /** The "open first" setting is applied once, the first time the popup is unlocked. */
  let startApplied = false;
  let codes = $state<CodeEntry[]>([]);
  let selected = $state<{ id: string; p: ItemPayload } | null>(null);
  let code = $state<{ code: string; remaining: number } | null>(null);
  let reveal = $state(false);
  let pendingSave = $state<PendingSave | null>(null);
  // Shared vaults someone else owns: saving there waits until the owner's safety number is
  // confirmed on this device (the "Shared vaults" view).
  let shared = $state<SharedVault[]>([]);
  const unverified = $derived(shared.filter((v) => !v.verified));
  let owners = $state<Record<string, VaultOwner | { error: string }>>({});
  let matched = $state<Record<string, boolean>>({});
  let mismatch = $state<Record<string, boolean>>({});
  let confirmFill = $state<{ id: string; info: ConfirmInfo } | null>(null);
  /** This account's safety number (Settings), for whoever shares a vault with this person. */
  let mySafety = $state("");
  $effect(() => {
    if (view === "settings" && !mySafety && status?.state === "unlocked")
      void rpc<string>({ t: "mySafetyNumber" }).then(
        (fp) => (mySafety = groupSafetyNumber(fp)),
        () => {},
      );
  });
  let settings = $state<Settings>(DEFAULT_SETTINGS);
  let clipCheck = $state(false);
  let searchEl = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLElement | null>(null);

  // PIN unlock: the locked view asks for the PIN first when this device has one.
  let pin = $state("");
  let useMaster = $state(false);
  /** Why the PIN gave way to the master password (an i18n key), shown on the password form. */
  let pinNote = $state("");
  async function submitPin() {
    if (busy || !/^\d{6}$/.test(pin)) return;
    await run(async () => {
      const r = await rpc<PinResult>({ t: "unlockPin", pin });
      pin = "";
      if (r.done) return refresh();
      if ("attemptsLeft" in r) throw new Error(t("pin.wrong", { n: r.attemptsLeft }));
      pinNote = r.fallback;
      useMaster = true;
      await refresh();
    });
  }
  // PIN settings (unlocked)
  let pinOn = $state<boolean | null>(null);
  let pinNew = $state("");
  let pinRepeat = $state("");
  let pinPw = $state("");
  let pinEditing = $state(false);
  $effect(() => {
    if (view === "settings" && pinOn === null && status?.state === "unlocked")
      void rpc<boolean>({ t: "pinState" }).then(
        (on) => (pinOn = on),
        () => {},
      );
  });
  async function savePin(e: SubmitEvent) {
    e.preventDefault();
    await run(async () => {
      if (!/^\d{6}$/.test(pinNew)) throw new Error("err.pinFormat");
      if (pinNew !== pinRepeat) throw new Error("err.pinMatch");
      pinOn = await rpc<boolean>({ t: "pinEnable", password: pinPw, pin: pinNew });
      pinNew = pinRepeat = pinPw = "";
      pinEditing = false;
    });
  }

  // login / unlock. A build made for one instance offers it again after "Change server".
  let server = $state(BAKED_SERVER ?? "");
  let email = $state("");
  let password = $state("");
  let secretKey = $state("");
  let tfaCode = $state("");
  let twoFactor = $state<{ invalid: boolean } | null>(null);
  // Bot check the server asked for (shown instead of the form until it resolves).
  let challenge = $state<{ origin: string; action: string; resolve: (token: string) => void; reject: (e: Error) => void } | null>(null);

  function askChallenge(c: { origin: string; action: string }): Promise<string> {
    return new Promise((resolve, reject) => {
      challenge = {
        ...c,
        resolve: (token) => {
          challenge = null;
          resolve(token);
        },
        reject: (e) => {
          challenge = null;
          reject(e);
        },
      };
    });
  }

  /** Log in; a bot check or a second factor makes the background stop and ask the popup. */
  async function submitLogin(code?: string) {
    let token: string | undefined;
    for (let checks = 0; ;) {
      const r = await rpc<LoginResult>({
        t: "login",
        email,
        password,
        secretKey,
        ...(code ? { code } : {}),
        ...(token ? { challenge: token } : {}),
      });
      if (r.done) {
        password = "";
        tfaCode = "";
        twoFactor = null;
        await refresh();
        return;
      }
      if ("challenge" in r) {
        if (++checks > 2) throw new Error("err.challengeFailed");
        token = await askChallenge(r.challenge);
        continue;
      }
      twoFactor = { invalid: r.invalid };
      tfaCode = "";
      return;
    }
  }

  // edit
  let draft = $state<LoginDraft & { id?: string }>({ title: "" });
  let revealDraft = $state(false);
  const MATCH_RULES = ["domain", "host", "startsWith", "exact", "never"] as const;
  const draftDomain = $derived(draft.url ? registrableDomain(draft.url) : null);

  // generator
  let gen = $state({ passphrase: false, length: 20, upper: true, digits: true, symbols: true, words: 5 });
  let generated = $state("");
  let genFor = $state<"edit" | null>(null);

  const host = $derived(status && "baseUrl" in status ? new URL(status.baseUrl).hostname : "");
  const tabUrl = $derived(tab?.url && /^https?:/.test(tab.url) ? tab.url : undefined);
  const siteHost = $derived(tabUrl ? new URL(tabUrl).hostname : "");
  const matching = $derived(items.filter((i) => i.matches));
  // Suggestions only while not searching: a search result list is already filtered by the user.
  const related = $derived(q ? [] : items.filter((i) => !i.matches && i.related));
  const others = $derived(items.filter((i) => !i.matches && (q || !i.related)));
  // Firefox (MV3) lets people withhold "access to all websites"; without it the popup can't
  // see the page, so nothing matches and nothing can be filled. Ask, with a clear reason.
  let siteAccess = $state(true);
  const entropy = $derived(
    Math.round(
      gen.passphrase
        ? passphraseEntropy({ words: gen.words, includeNumber: gen.digits })
        : passwordEntropy({ length: gen.length, upper: gen.upper, digits: gen.digits, symbols: gen.symbols }),
    ),
  );

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    busy = true;
    error = "";
    errorKey = "";
    try {
      return await fn();
    } catch (e) {
      error = errorText(e);
      errorKey = e instanceof Error ? e.message : "";
    } finally {
      busy = false;
    }
  }

  async function currentTab(): Promise<chrome.tabs.Tab | null> {
    // Opened as a window from the in-page menu ("Unlock PaoPass"): the page's tab is passed in.
    const param = Number(new URLSearchParams(location.search).get("tab"));
    if (Number.isSafeInteger(param) && param > 0) return chrome.tabs.get(param).catch(() => null);
    return (await chrome.tabs.query({ active: true, currentWindow: true }))[0] ?? null;
  }

  async function refresh() {
    status = await rpc<Status>({ t: "status" });
    settings = await rpc<Settings>({ t: "settings" });
    if (status.state === "unlocked") {
      if (!startApplied) {
        startApplied = true;
        if (settings.startView === "codes" && view === "list") showHome("codes");
      }
      siteAccess = await chrome.permissions.contains({ origins: ["<all_urls>"] }).catch(() => true);
      tab = await currentTab();
      await load();
      void syncList();
      if (tab?.id) pendingSave = await rpc<PendingSave | null>({ t: "pendingSave", tabId: tab.id });
      shared = await rpc<SharedVault[]>({ t: "sharedVaults" });
    }
  }

  async function openShared() {
    error = "";
    errorKey = "";
    view = "shared";
    matched = {};
    mismatch = {};
    shared = await rpc<SharedVault[]>({ t: "sharedVaults" }).catch(() => shared);
    for (const v of shared)
      void rpc<VaultOwner>({ t: "vaultOwner", vaultId: v.id }).then(
        (o) => (owners[v.id] = o),
        (e) => (owners[v.id] = { error: errorText(e) }),
      );
  }

  async function confirmVault(vaultId: string) {
    const o = owners[vaultId];
    if (!o || "error" in o || !matched[vaultId]) return;
    const r = await run(() => rpc<VaultOwner>({ t: "confirmOwner", vaultId, fingerprint: o.fingerprint }));
    if (!r) return;
    owners[vaultId] = r;
    const confirmed = shared.find((v) => v.id === vaultId);
    const readOnly = confirmed?.role === "read";
    shared = await rpc<SharedVault[]>({ t: "sharedVaults" });
    // A save this tab was refused for goes through now, if it was refused for this vault.
    const waiting = tab?.id ? await rpc<PendingSave | null>({ t: "pendingSave", tabId: tab.id }).catch(() => null) : null;
    if (waiting?.refused && tab?.id && waiting.vault === confirmed?.name) {
      view = "list";
      const saved = await savePending();
      if (saved) {
        flash = t("shared.doneSaved", { host: new URL(waiting.url).hostname, vault: waiting.vault ?? "" });
        setTimeout(() => (flash = ""), 6000);
      }
      return;
    }
    flash = readOnly ? t("shared.doneRead") : t("shared.done");
    setTimeout(() => (flash = ""), 4000);
  }

  /**
   * Save the waiting password where it was offered. A refused save (an unverified shared vault)
   * keeps the offer, now marked `refused`, with "Save in my personal vault instead".
   */
  async function savePending(): Promise<boolean> {
    const ok = await run(async () => {
      await rpc({ t: "savePending", tabId: tab!.id! });
      return true;
    });
    if (ok) {
      pendingSave = null;
      await load();
    } else pendingSave = await rpc<PendingSave | null>({ t: "pendingSave", tabId: tab!.id! }).catch(() => pendingSave);
    return !!ok;
  }

  async function savePendingPersonal() {
    const ok = await run(async () => {
      await rpc({ t: "savePendingPersonal", tabId: tab!.id! });
      return true;
    });
    if (!ok) return;
    pendingSave = null;
    await load();
    flash = t("pending.savedPersonal");
    setTimeout(() => (flash = ""), 4000);
  }
  refresh().catch((e) => (error = errorText(e)));
  void chrome.permissions
    .contains({ permissions: ["clipboardRead"] })
    .then((v) => (clipCheck = v))
    .catch(() => {});

  async function load() {
    items = await rpc<ItemSummary[]>({ t: "list", tabUrl, q: q || undefined });
  }

  // ---- authenticator: codes come from the background (never the secrets), refreshed every second
  async function loadCodes() {
    codes = await rpc<CodeEntry[]>({ t: "codes", q: q || undefined }).catch(() => codes);
  }
  function showHome(h: Home) {
    home = h;
    view = h;
    error = "";
    errorKey = "";
    if (h === "codes") void loadCodes();
    queueMicrotask(() => searchEl?.focus());
  }
  function onSearchInput() {
    if (view === "codes") void loadCodes();
    else void load();
  }
  $effect(() => {
    if (view !== "codes" || status?.state !== "unlocked") return;
    const h = setInterval(() => void loadCodes(), 1000);
    return () => clearInterval(h);
  });
  async function pinCode(e: CodeEntry) {
    const ok = await run(() => rpc<boolean>({ t: "pinCode", id: e.id, on: !e.favorite }));
    if (ok) await loadCodes();
  }
  const prettyCode = (c: string) =>
    c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c.length === 8 ? `${c.slice(0, 4)} ${c.slice(4)}` : c;

  // ---- sync with the vault: the list shows what is cached, then refreshes once the sync is done
  let sync = $state<SyncState>({ at: 0 });
  let syncing = $state(false);
  async function syncList() {
    if (syncing) return;
    syncing = true;
    try {
      sync = await rpc<SyncState>({ t: "sync", wait: true });
      if (status?.state === "unlocked") await load();
    } finally {
      syncing = false;
    }
  }
  const syncLabel = $derived(
    sync.error
      ? t("sync.failed")
      : sync.at
        ? t("sync.at", { time: new Date(sync.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })
        : t("sync.never"),
  );

  async function open(id: string) {
    const p = await rpc<ItemPayload>({ t: "item", id });
    selected = { id, p };
    reveal = false;
    view = "detail";
    code = p.type === "login" && p.totp ? await rpc({ t: "totp", id }) : null;
  }

  async function fill(id: string, confirm = false) {
    if (!tab?.id) return;
    const r = await run(() => rpc<FillResult>({ t: "fill", id, tabId: tab!.id!, confirm }));
    if (r === true) window.close();
    else if (r) confirmFill = { id, info: r.confirm };
  }

  async function requestAccess() {
    // Must run in the click handler (user gesture). Firefox may close the popup for its prompt.
    siteAccess = await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
    if (siteAccess) await refresh();
  }

  /** Secret Key field: a pasted setup code fills the e-mail and the key (same server only). */
  function useSetupCode() {
    const r = readSetupCode(secretKey, status && "baseUrl" in status ? status.baseUrl : undefined);
    if (!r) return;
    if ("error" in r) {
      error = t(r.error, { host: r.host ?? "" });
      return;
    }
    error = "";
    email = r.code.email;
    secretKey = r.code.secretKey;
  }

  async function copyCode(id: string) {
    const r = await run(() => rpc<{ code: string; remaining: number }>({ t: "totp", id }));
    if (r) await c(r.code);
  }

  /**
   * "Use here" always asks first (lib/policy.ts `linkPlan`). The answer goes back with the origin
   * the question was asked for, so nothing is linked if the tab has moved on meanwhile.
   */
  let linkAsk = $state<({ id: string; title: string } & LinkAsk) | null>(null);

  async function linkHere(id: string, confirmOrigin?: string) {
    if (!tab?.id) return;
    const r = await run(() =>
      rpc<LinkResult>({ t: "linkSite", id, tabId: tab!.id!, ...(confirmOrigin ? { confirm: confirmOrigin } : {}) }),
    );
    if (!r) {
      // Refused (e.g. the tab is on another page now): that question no longer applies.
      if (confirmOrigin) linkAsk = null;
      return;
    }
    if ("confirm" in r) {
      linkAsk = { id, title: items.find((i) => i.id === id)?.title ?? "", ...r.confirm };
      return;
    }
    linkAsk = null;
    await load();
    flash = t("linked", { host: siteHost });
    setTimeout(() => (flash = ""), 2500);
  }

  async function c(v: string | undefined) {
    if (!v) return;
    const s = await run(() => copy(v));
    if (s === undefined) return;
    flash = t("copied", { s });
    setTimeout(() => (flash = ""), 2500);
  }

  function back() {
    confirmFill = null;
    error = "";
    errorKey = "";
    if (view === "generator" && genFor === "edit") {
      view = "edit";
      genFor = null;
    } else if (view === "edit" && draft.id && selected) view = "detail";
    else {
      view = home;
      selected = null;
      if (home === "codes") void loadCodes();
      queueMicrotask(() => searchEl?.focus());
    }
  }

  function newLogin() {
    const origin = tabUrl ? new URL(tabUrl).origin : "";
    draft = {
      title: tabUrl ? new URL(tabUrl).hostname.replace(/^www\./, "") : "",
      url: origin,
      match: "domain",
      username: "",
      password: "",
      totp: "",
      note: "",
    };
    revealDraft = false;
    view = "edit";
  }

  function editLogin() {
    if (selected?.p.type !== "login") return;
    const p = selected.p;
    draft = {
      id: selected.id,
      title: p.title,
      username: p.username ?? p.email ?? "",
      password: p.password ?? "",
      url: p.urls?.[0]?.url ?? "",
      match: p.urls?.[0]?.match ?? "domain",
      totp: p.totp ?? "",
      note: p.note ?? "",
    };
    revealDraft = false;
    view = "edit";
  }

  async function saveDraft() {
    const { id, ...d } = draft;
    const body: LoginDraft = {
      title: d.title,
      ...(d.username ? { username: d.username } : {}),
      ...(d.password ? { password: d.password } : {}),
      ...(d.url ? { url: d.url, ...(d.match ? { match: d.match } : {}) } : {}),
      ...(d.totp ? { totp: d.totp } : {}),
      ...(d.note ? { note: d.note } : {}),
    };
    const newId = await run(() =>
      id ? rpc<string>({ t: "updateLogin", id, draft: body }) : rpc<string>({ t: "createLogin", draft: body }),
    );
    if (!newId) return;
    await load();
    await open(newId);
    flash = t("saved");
    setTimeout(() => (flash = ""), 2000);
  }

  function regenerate() {
    try {
      generated = gen.passphrase
        ? generatePassphrase({ words: gen.words, separator: "-", capitalize: gen.upper, includeNumber: gen.digits })
        : generatePassword({ length: gen.length, upper: gen.upper, digits: gen.digits, symbols: gen.symbols });
    } catch (e) {
      error = errorText(e);
    }
  }

  function openGenerator(forEdit: boolean) {
    genFor = forEdit ? "edit" : null;
    regenerate();
    view = "generator";
  }

  async function setSettings(patch: Partial<Settings>) {
    const next = await run(() => rpc<Settings>({ t: "setSettings", patch }));
    if (next) settings = next;
    // Language changes re-render everything (see the {#key} below).
    lang = currentLang();
  }

  async function toggleClipCheck(on: boolean) {
    // Must run in the click handler (user gesture) for the permission prompt.
    clipCheck = on
      ? await chrome.permissions.request({ permissions: ["clipboardRead"] }).catch(() => false)
      : !(await chrome.permissions.remove({ permissions: ["clipboardRead"] }).catch(() => false));
  }

  async function lockNow() {
    await run(async () => {
      await rpc({ t: "lock" });
      view = home;
      selected = null;
      await refresh();
    });
  }

  // Signing out needs the Secret Key to come back, so it takes a second, deliberate click.
  let logoutArmed = $state(false);
  let logoutTimer: ReturnType<typeof setTimeout> | undefined;
  async function logout() {
    if (!logoutArmed) {
      logoutArmed = true;
      clearTimeout(logoutTimer);
      logoutTimer = setTimeout(() => (logoutArmed = false), 4000);
      return;
    }
    logoutArmed = false;
    await run(async () => {
      status = await rpc<Status>({ t: "logout" });
      view = home;
      selected = null;
      items = [];
    });
  }

  function rows(): HTMLElement[] {
    return [...(listEl?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
  }

  function onKey(e: KeyboardEvent) {
    if (status?.state !== "unlocked") return;
    const el = e.target as HTMLElement;
    const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
    if (e.key === "/" && !typing && (view === "list" || view === "codes")) {
      e.preventDefault();
      searchEl?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (confirmFill) confirmFill = null;
      else if (view !== "list" && view !== "codes") back();
      else if (q) {
        q = "";
        onSearchInput();
      } else window.close();
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (view === "list" || view === "codes")) {
      const r = rows();
      if (!r.length) return;
      e.preventDefault();
      const i = r.indexOf(el);
      const next = e.key === "ArrowDown" ? (i < 0 ? 0 : Math.min(i + 1, r.length - 1)) : i <= 0 ? -1 : i - 1;
      if (next < 0) searchEl?.focus();
      else r[next]!.focus();
    }
  }

  function onSearchEnter(e: KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (view === "codes") {
      if (codes[0]?.code) void c(codes[0].code);
      return;
    }
    const first = items[0];
    if (!first) return;
    if (first.matches && first.type === "login") void fill(first.id);
    else void open(first.id);
  }

  let timer: ReturnType<typeof setInterval> | undefined;
  $effect(() => {
    clearInterval(timer);
    if (view === "detail" && selected && code)
      timer = setInterval(() => void rpc<typeof code>({ t: "totp", id: selected!.id }).then((v) => (code = v)), 1000);
    return () => clearInterval(timer);
  });

  const viewTitle = $derived(
    view === "detail"
      ? (selected?.p.title ?? "")
      : view === "edit"
        ? t(draft.id ? "edit.edit" : "edit.new")
        : view === "generator"
          ? t("gen.title")
          : view === "settings"
            ? t("settings")
            : view === "shared"
              ? t("shared.title")
              : "",
  );
</script>

<svelte:window onkeydown={onKey} />

<!-- After a wrong master password: the way back is the web vault's recovery, on this server only. -->
{#snippet forgotHint(baseUrl: string)}
  <p class="small" data-testid="forgot-hint" style="margin:0">
    {t("forgot.hint")}
    <a href={baseUrl} target="_blank" rel="noopener noreferrer">{baseUrl}</a>
  </p>
{/snippet}

{#key lang}
  <div class="app">
    {#if status && "baseUrl" in status}
      <!-- Anti-phishing: the connected instance is always visible, as text only. -->
      <div class="instance" title={status.baseUrl}>
        <Icon name="server" size={14} />
        <span class="sr-only">{t("instance.label")}:</span>
        <strong class="host ellipsis">{host}</strong>
        {#if status.instanceName}<span class="iname ellipsis">· {status.instanceName}</span>{/if}
      </div>
      {#if status.outdated}<p class="small warn pad" role="status" style="margin:0">{t("outdated")}</p>{/if}
    {/if}

    {#if !status}
      <div class="pad muted" aria-busy="true">{t("working")}</div>
    {:else if status.state === "setup"}
      <form
        class="pad stack center"
        onsubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            // A setup code (Settings → Security → Add a device) carries server, e-mail and Secret Key.
            const r = readSetupCode(server);
            if (r && "error" in r) throw new Error(t(r.error, { host: r.host ?? "" }));
            status = await rpc<Status>({ t: "setServer", url: r ? r.code.origin : server });
            if (r) {
              email = r.code.email;
              secretKey = r.code.secretKey;
            }
          });
        }}
      >
        <div class="brand">
          <span class="brand-mark"><Icon name="key" /></span>
          <h1>{t("setup.title")}</h1>
        </div>
        <label class="field">
          {t("setup.server")}<input
            placeholder="https://pass.example.com"
            required
            autocomplete="url"
            spellcheck="false"
            bind:value={server}
          />
        </label>
        <p class="small muted" style="margin:0">{t("setup.hint")}</p>
        {#if BAKED_SERVER}<p class="small" style="margin:0">{t("setup.baked", { host: new URL(BAKED_SERVER).host })}</p>{/if}
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        <button class="primary" disabled={busy}>{t("continue")}</button>
      </form>
    {:else if status.state === "login"}
      {#if challenge}
        {@const c = challenge}
        <Challenge origin={c.origin} action={c.action} onresult={c.resolve} oncancel={() => c.reject(new Error("challenge.cancelled"))} />
      {:else if twoFactor}
        <form
          class="pad stack"
          onsubmit={(e) => {
            e.preventDefault();
            void run(() => submitLogin(tfaCode.trim()));
          }}
        >
          <h1>{t("twoFactor.title")}</h1>
          <p class="small muted" style="margin:0">{t("twoFactor.hint")}</p>
          <label class="field">
            {t("twoFactor.code")}
            <!-- svelte-ignore a11y_autofocus -->
            <input
              class="mono"
              placeholder={t("twoFactor.code")}
              inputmode="numeric"
              autocomplete="one-time-code"
              required
              autofocus
              maxlength="64"
              bind:value={tfaCode}
            />
          </label>
          {#if twoFactor.invalid}<p class="error" role="alert">{t("twoFactor.invalid")}</p>{/if}
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <button class="primary" disabled={busy}>{busy ? t("working") : t("verify")}</button>
          <button type="button" class="ghost small" onclick={() => (twoFactor = null)}>{t("back")}</button>
        </form>
      {:else}
        <form
          class="pad stack"
          onsubmit={(e) => {
            e.preventDefault();
            void run(() => submitLogin());
          }}
        >
          <h1>{t("login.title")}</h1>
          <label class="field">
            {t("email")}<input type="email" placeholder={t("email")} autocomplete="username" required bind:value={email} />
          </label>
          <label class="field">
            {t("masterPassword")}<input
              type="password"
              placeholder={t("masterPassword")}
              autocomplete="current-password"
              required
              bind:value={password}
            />
          </label>
          <label class="field">
            {t("secretKey.label")}<input
              class="mono"
              placeholder={t("secretKey.placeholder")}
              autocomplete="off"
              spellcheck="false"
              required
              bind:value={secretKey}
              oninput={useSetupCode}
            />
          </label>
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          {#if errorKey === "err.badLogin"}{@render forgotHint(status.baseUrl)}{/if}
          <button class="primary" disabled={busy}>{busy ? t("working") : t("login.submit")}</button>
          <button
            type="button"
            class="ghost small"
            onclick={async () => {
              await chrome.storage.local.remove(["server", "instance"]);
              await refresh();
            }}
          >
            {t("changeServer")}
          </button>
        </form>
      {/if}
    {:else if status.state === "locked" && status.pin && !useMaster}
      <form
        class="pad stack center"
        data-testid="pin-unlock"
        onsubmit={(e) => {
          e.preventDefault();
          void submitPin();
        }}
      >
        <div class="brand">
          <span class="brand-mark"><Icon name="lock" /></span>
          <h1>{t("locked.title")}</h1>
        </div>
        <span class="small muted">{status.email}</span>
        <label class="field">
          {t("pin.label")}
          <!-- svelte-ignore a11y_autofocus -->
          <input
            class="pin"
            type="password"
            inputmode="numeric"
            maxlength="6"
            autocomplete="one-time-code"
            autofocus
            required
            bind:value={pin}
            oninput={(e) => {
              pin = e.currentTarget.value.replace(/\D/g, "").slice(0, 6);
              if (pin.length === 6) void submitPin();
            }}
          />
        </label>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        <button class="primary" disabled={busy}>{busy ? t("working") : t("unlock")}</button>
        <button type="button" class="ghost small" onclick={() => ((useMaster = true), (error = ""))}>{t("pin.useMaster")}</button>
      </form>
    {:else if status.state === "locked"}
      <form
        class="pad stack center"
        onsubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await rpc({ t: "unlock", password });
            password = "";
            await refresh();
          });
        }}
      >
        <div class="brand">
          <span class="brand-mark"><Icon name="lock" /></span>
          <h1>{t("locked.title")}</h1>
        </div>
        <span class="small muted">{status.email}</span>
        {#if pinNote}<p class="error" role="alert">{t(pinNote as Key)}</p>{/if}
        <label class="field">
          {t("masterPassword")}
          <!-- svelte-ignore a11y_autofocus -->
          <input
            type="password"
            placeholder={t("masterPassword")}
            autocomplete="current-password"
            autofocus
            required
            bind:value={password}
          />
        </label>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        {#if errorKey === "err.wrongMaster"}{@render forgotHint(status.baseUrl)}{/if}
        <button class="primary" disabled={busy}>{busy ? t("working") : t("unlock")}</button>
        {#if status.pin}
          <button type="button" class="ghost small" onclick={() => ((useMaster = false), (pinNote = ""), (error = ""))}>
            {t("pin.usePin")}
          </button>
        {/if}
        <button type="button" class="ghost small" onclick={logout}>
          <Icon name="logout" size={14} />{logoutArmed ? t("logoutConfirm") : t("logout")}
        </button>
      </form>
    {:else}
      <header class="bar">
        {#if view === "list" || view === "codes"}
          <label class="search">
            <Icon name="search" />
            <input
              type="search"
              placeholder={t("search")}
              aria-label={t("search.label")}
              bind:this={searchEl}
              bind:value={q}
              oninput={onSearchInput}
              onkeydown={onSearchEnter}
            />
          </label>
        {:else}
          <button class="icon" aria-label={t("back")} title={t("back")} onclick={back}><Icon name="back" /></button>
          <h1>{viewTitle}</h1>
        {/if}
        <button class="icon" aria-label={t("newLogin")} title={t("newLogin")} onclick={newLogin}><Icon name="plus" /></button>
        <button class="icon" aria-label={t("generator")} title={t("generator")} onclick={() => openGenerator(false)}>
          <Icon name="wand" />
        </button>
        <button class="icon" aria-label={t("settings")} title={t("settings")} onclick={() => (view = "settings")}>
          <Icon name="settings" />
        </button>
        <button class="icon" aria-label={t("lock")} title={t("lock")} onclick={lockNow}><Icon name="lock" /></button>
      </header>
      {#if view === "list" || view === "codes"}
        <div class="tabs" role="tablist" aria-label={t("codes.tabs")}>
          <button role="tab" aria-selected={view === "list"} data-testid="tab-list" onclick={() => showHome("list")}>
            <Icon name="key" size={14} />{t("codes.logins")}
          </button>
          <button role="tab" aria-selected={view === "codes"} data-testid="tab-codes" onclick={() => showHome("codes")}>
            <Icon name="clock" size={14} />{t("codes.title")}
          </button>
        </div>
      {/if}

      <div class="scroll">
        {#if confirmFill}
          <div class="card dialog stack" role="alertdialog" aria-labelledby="confirm-text">
            <div class="row warn"><Icon name="alert" /><strong>{t("fill")}?</strong></div>
            <p id="confirm-text" class="small" style="margin:0">
              {confirmFill.info.reason === "crossSite"
                ? t("confirm.crossSite", { frame: confirmFill.info.frameHost, top: confirmFill.info.topHost })
                : t("confirm.insecure", { frame: confirmFill.info.frameHost })}
            </p>
            <div class="row">
              <button class="primary" onclick={() => fill(confirmFill!.id, true)}>{t("confirm.fill")}</button>
              <button onclick={() => (confirmFill = null)}>{t("cancel")}</button>
            </div>
          </div>
        {/if}
        {#if error}<p class="error pad" role="alert" style="padding-bottom:0">{error}</p>{/if}
        {#if errorKey === "err.vaultUnverified" && view !== "shared"}
          <div class="pad row" style="padding-bottom:0">
            <button class="sm" onclick={openShared}><Icon name="user" size={14} />{t("shared.open")}</button>
          </div>
        {/if}
        <p class="small pad ok" role="status" style="padding-bottom:0;padding-top:{flash ? '0.5rem' : 0};margin:0">{flash}</p>

        {#if view === "list"}
          {#if pendingSave}
            <div class="card banner stack">
              <span class="small">
                {pendingSave.existingId
                  ? t("pending.update", { host: new URL(pendingSave.url).hostname })
                  : t("pending.new", { host: new URL(pendingSave.url).hostname })}
                {#if pendingSave.username}<b class="mono">“{displayUsername(pendingSave.username)}”</b>{/if}
                {#if pendingSave.existingId && pendingSave.vault}<br /><b>{t("inline.sharedVault", { vault: pendingSave.vault })}</b>{/if}
              </span>
              <div class="row">
                <button class="primary sm" onclick={() => savePending()}>
                  {pendingSave.existingId ? t("update") : t("save")}
                </button>
                {#if pendingSave.refused}
                  <!-- The waiting password is lost when PaoPass locks or the tab closes; comparing numbers can wait. -->
                  <button class="sm" onclick={savePendingPersonal}>{t("pending.personal")}</button>
                {/if}
                <button
                  class="sm"
                  onclick={async () => {
                    await rpc({ t: "dismissPending", tabId: tab!.id! });
                    pendingSave = null;
                  }}
                >
                  {t("notNow")}
                </button>
                <button
                  class="ghost sm"
                  onclick={async () => {
                    await rpc({ t: "neverPending", tabId: tab!.id! });
                    pendingSave = null;
                  }}
                >
                  {t("never")}
                </button>
              </div>
            </div>
          {/if}
          {#if unverified.length}
            <div class="card banner stack" role="note" data-testid="unverified-banner">
              <span class="row warn"><Icon name="alert" /><span class="small">{t("shared.banner")}</span></span>
              <div class="row"><button class="sm" onclick={openShared}>{t("shared.open")}</button></div>
            </div>
          {/if}
          <div bind:this={listEl}>
            {#if !siteAccess}
              <div class="card banner stack" role="note">
                <span class="row warn"><Icon name="alert" /><strong>{t("access.title")}</strong></span>
                <span class="small">{t("access.explain")}</span>
                <div class="row"><button class="primary sm" onclick={requestAccess}>{t("access.grant")}</button></div>
              </div>
            {/if}
            {#if matching.length}
              <h2 class="section">
                {t("thisSite")}{#if siteHost}<span class="muted"> · {siteHost}</span>{/if}
              </h2>
              <ul class="list site">
                {#each matching as it (it.id)}
                  <li class="item">
                    <button class="item-main" data-row onclick={() => open(it.id)}>
                      <span class="ticon"><Icon name={TYPE_ICON[it.type] ?? "box"} /></span>
                      <span class="txt"><span class="ellipsis">{it.title}</span><span class="t2 ellipsis">{it.subtitle}</span></span>
                    </button>
                    {#if it.hasTotp}
                      <button
                        class="icon"
                        aria-label={t("copyCodeOf", { title: it.title })}
                        title={t("copyCode")}
                        onclick={() => copyCode(it.id)}
                      >
                        <Icon name="clock" />
                      </button>
                    {/if}
                    <button class="primary sm" onclick={() => fill(it.id)}>{t("fill")}</button>
                  </li>
                {/each}
              </ul>
            {:else if siteHost && !q}
              <div class="card banner stack">
                <span class="small">{t("site.none", { host: siteHost })}</span>
                {#if related.length}
                  <span class="small muted">{t("site.related")}</span>
                  <ul class="list flush">
                    {#each related.slice(0, 5) as it (it.id)}
                      <li class="item">
                        <button class="item-main" data-row onclick={() => open(it.id)}>
                          <span class="ticon"><Icon name={TYPE_ICON[it.type] ?? "box"} /></span>
                          <span class="txt"><span class="ellipsis">{it.title}</span><span class="t2 ellipsis">{it.subtitle}</span></span>
                        </button>
                        <button class="sm" title={t("site.linkHint", { host: siteHost })} onclick={() => linkHere(it.id)}>
                          {t("site.link")}
                        </button>
                      </li>
                    {/each}
                  </ul>
                {/if}
                {#if linkAsk}
                  <div class="card dialog stack" role="alertdialog" aria-labelledby="link-ask-title" aria-describedby="link-ask-body">
                    <div class="row warn">
                      <Icon name="alert" /><strong id="link-ask-title">{t("site.askTitle", { title: linkAsk.title })}</strong>
                    </div>
                    <p id="link-ask-body" class="small" style="margin:0">
                      {#if linkAsk.saved.length}{t("site.askOther", { saved: linkAsk.saved.join(", "), page: linkAsk.page })}
                      {:else}{t("site.askNoSite", { page: linkAsk.page, title: linkAsk.title })}{/if}
                      {#if linkAsk.domain}{t("site.askDomain", { page: linkAsk.page, domain: linkAsk.domain })}{/if}
                      {#if linkAsk.vault}{t("site.askShared", { vault: linkAsk.vault })}{/if}
                    </p>
                    <div class="row">
                      <button class="primary" onclick={() => (linkAsk = null)}>{t("cancel")}</button>
                      <button onclick={() => linkHere(linkAsk!.id, linkAsk!.origin)}>{t("site.askYes", { page: linkAsk.page })}</button>
                    </div>
                  </div>
                {/if}
                <div class="row"><button class="sm" onclick={newLogin}><Icon name="plus" size={14} />{t("site.new")}</button></div>
              </div>
            {/if}
            <h2 class="section">{q ? t("results") : t("allItems")}</h2>
            {#if !others.length && !matching.length}
              <p class="pad small muted" style="margin:0">{q ? t("noResults") : t("noItems")}</p>
            {/if}
            <ul class="list">
              {#each others.slice(0, 200) as it (it.id)}
                <li class="item">
                  <button class="item-main" data-row onclick={() => open(it.id)}>
                    <span class="ticon"><Icon name={TYPE_ICON[it.type] ?? "box"} /></span>
                    <span class="txt"><span class="ellipsis">{it.title}</span><span class="t2 ellipsis">{it.subtitle}</span></span>
                    {#if it.favorite}<span class="muted" title={t("favorite")}>
                        <Icon name="star" size={14} /><span class="sr-only">{t("favorite")}</span>
                      </span>{/if}
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {:else if view === "codes"}
          <div bind:this={listEl}>
            {#if !codes.length}
              <p class="pad small muted" style="margin:0">{q ? t("noResults") : t("codes.none")}</p>
            {/if}
            <ul class="list codes" data-testid="codes-list">
              {#each codes as e (e.id + ":" + e.key)}
                <li class="item">
                  <button class="item-main" data-row title={t("codes.open")} onclick={() => open(e.id)}>
                    <span class="ticon"><Icon name="clock" /></span>
                    <span class="txt"><span class="ellipsis">{e.title}</span><span class="t2 ellipsis">{e.subtitle}</span></span>
                  </button>
                  {#if e.code}
                    <button
                      class="otp mono"
                      class:low={e.remaining <= 5}
                      aria-label={t("copyCodeOf", { title: e.subtitle ? `${e.title} · ${e.subtitle}` : e.title })}
                      title={t("copyCode")}
                      data-testid="code"
                      onclick={() => c(e.code)}
                    >
                      {prettyCode(e.code)}
                    </button>
                    <span class="secs" class:low={e.remaining <= 5} aria-label={t("codes.secondsLeft", { n: e.remaining })}>
                      {e.remaining}s
                    </span>
                    <button
                      class="icon"
                      aria-label={t("copyCodeOf", { title: e.subtitle ? `${e.title} · ${e.subtitle}` : e.title })}
                      title={t("copyCode")}
                      onclick={() => c(e.code)}
                    >
                      <Icon name="copy" />
                    </button>
                  {:else}
                    <span class="small muted">{t("codes.invalid")}</span>
                  {/if}
                  {#if e.canPin}
                    <button
                      class="icon star"
                      class:on={e.favorite}
                      aria-pressed={e.favorite}
                      aria-label={e.favorite
                        ? t("codes.unpin", { title: e.subtitle ? `${e.title} · ${e.subtitle}` : e.title })
                        : t("codes.pin", { title: e.subtitle ? `${e.title} · ${e.subtitle}` : e.title })}
                      title={e.favorite
                        ? t("codes.unpin", { title: e.subtitle ? `${e.title} · ${e.subtitle}` : e.title })
                        : t("codes.pin", { title: e.subtitle ? `${e.title} · ${e.subtitle}` : e.title })}
                      data-testid="pin"
                      onclick={() => pinCode(e)}
                    >
                      <Icon name="star" />
                    </button>
                  {:else if e.favorite}
                    <span class="star on" title={t("favorite")}><Icon name="star" /></span>
                  {/if}
                </li>
              {/each}
            </ul>
          </div>
        {:else if view === "detail" && selected}
          {@const p = selected.p}
          <div class="pad stack">
            {#if p.type === "login"}
              <dl class="kv">
                {#if p.username || p.email}
                  <dt>{t("username")}</dt>
                  <dd class="ellipsis">{p.username ?? p.email}</dd>
                  <span class="acts">
                    <button class="icon" aria-label={t("copyUsername")} title={t("copyUsername")} onclick={() => c(p.username ?? p.email)}>
                      <Icon name="copy" />
                    </button>
                  </span>
                {/if}
                {#if p.password}
                  <dt>{t("password")}</dt>
                  <dd class="mono">{reveal ? p.password : "••••••••••"}</dd>
                  <span class="acts">
                    <button
                      class="icon"
                      aria-label={reveal ? t("hidePassword") : t("showPassword")}
                      title={reveal ? t("hidePassword") : t("showPassword")}
                      aria-pressed={reveal}
                      onclick={() => (reveal = !reveal)}
                    >
                      <Icon name={reveal ? "eyeOff" : "eye"} />
                    </button>
                    <button class="icon" aria-label={t("copyPassword")} title={t("copyPassword")} onclick={() => c(p.password)}>
                      <Icon name="copy" />
                    </button>
                  </span>
                {/if}
                {#if code}
                  <dt>{t("totp")}</dt>
                  <dd>
                    <span class="code">{code.code}</span> <span class="muted small">{t("totp.remaining", { s: code.remaining })}</span>
                  </dd>
                  <span class="acts">
                    <button class="icon" aria-label={t("copyCode")} title={t("copyCode")} onclick={() => c(code!.code)}>
                      <Icon name="copy" />
                    </button>
                  </span>
                {/if}
                {#each p.urls ?? [] as u, i (i)}
                  <dt>{t("website")}</dt>
                  <dd class="ellipsis small">{u.url}</dd>
                  <span></span>
                {/each}
              </dl>
              <div class="row">
                {#if tabUrl}<button class="primary spacer" onclick={() => fill(selected!.id)}>{t("fillHere")}</button>{/if}
                <button onclick={editLogin}><Icon name="pencil" size={14} />{t("edit")}</button>
              </div>
            {:else if p.type === "card"}
              <dl class="kv">
                {#if p.cardholder}<dt>{t("card.holder")}</dt>
                  <dd>{p.cardholder}</dd>
                  <span></span>{/if}
                <dt>{t("card.number")}</dt>
                <dd class="mono">{reveal ? p.number : `•••• ${p.number?.slice(-4) ?? ""}`}</dd>
                <span class="acts">
                  <button
                    class="icon"
                    aria-label={reveal ? t("hideNumber") : t("showNumber")}
                    aria-pressed={reveal}
                    onclick={() => (reveal = !reveal)}
                  >
                    <Icon name={reveal ? "eyeOff" : "eye"} />
                  </button>
                  <button class="icon" aria-label={t("copy")} onclick={() => c(p.number)}><Icon name="copy" /></button>
                </span>
                {#if p.expMonth || p.expYear}<dt>{t("card.expiry")}</dt>
                  <dd class="mono">{p.expMonth}/{p.expYear}</dd>
                  <span></span>{/if}
                {#if p.cvv}<dt>{t("card.cvv")}</dt>
                  <dd class="mono">{reveal ? p.cvv : "•••"}</dd>
                  <span class="acts">
                    <button class="icon" aria-label={t("copy")} onclick={() => c(p.cvv)}><Icon name="copy" /></button>
                  </span>{/if}
              </dl>
            {:else if p.type === "alias"}
              <dl class="kv">
                <dt>{t("alias")}</dt>
                <dd class="mono">{p.address}</dd>
                <span class="acts">
                  <button class="icon" aria-label={t("copy")} onclick={() => c(p.address)}><Icon name="copy" /></button>
                </span>
              </dl>
            {:else}
              <p class="small muted" style="margin:0">{t("item.openInVault")}</p>
            {/if}
            {#if p.note}<div class="field">{t("note")}<span style="white-space:pre-wrap;color:var(--text)">{p.note}</span></div>{/if}
          </div>
        {:else if view === "edit"}
          <form
            class="pad stack"
            onsubmit={(e) => {
              e.preventDefault();
              void saveDraft();
            }}
          >
            <label class="field">{t("title")}<input required maxlength="200" bind:value={draft.title} /></label>
            <label class="field">{t("username")}<input autocomplete="off" maxlength="512" bind:value={draft.username} /></label>
            <div class="field">
              <label for="draft-pw">{t("password")}</label>
              <div class="row">
                <input
                  id="draft-pw"
                  class="mono"
                  type={revealDraft ? "text" : "password"}
                  autocomplete="new-password"
                  maxlength="1024"
                  bind:value={draft.password}
                />
                <button
                  type="button"
                  class="icon"
                  aria-label={revealDraft ? t("hidePassword") : t("showPassword")}
                  title={revealDraft ? t("hidePassword") : t("showPassword")}
                  aria-pressed={revealDraft}
                  onclick={() => (revealDraft = !revealDraft)}
                >
                  <Icon name={revealDraft ? "eyeOff" : "eye"} />
                </button>
                <button type="button" class="icon" aria-label={t("generate")} title={t("generate")} onclick={() => openGenerator(true)}>
                  <Icon name="wand" />
                </button>
              </div>
            </div>
            <label class="field">
              {t("website")}<input inputmode="url" placeholder="https://" maxlength="2048" bind:value={draft.url} />
            </label>
            {#if draft.url}
              <label class="field">
                {t("edit.match")}
                <select bind:value={draft.match}>
                  {#each MATCH_RULES as m (m)}<option value={m}>{t(`match.${m}`)}</option>{/each}
                </select>
              </label>
              {#if (draft.match ?? "domain") === "domain" && draftDomain}
                <p class="small muted" style="margin:0">{t("match.domainHint", { domain: draftDomain })}</p>
              {/if}
            {/if}
            <label class="field">
              {t("totp.secret")}<input class="mono" autocomplete="off" spellcheck="false" maxlength="1024" bind:value={draft.totp} />
            </label>
            <label class="field">{t("note")}<textarea rows="3" maxlength="10000" bind:value={draft.note}></textarea></label>
            <div class="row">
              <button class="primary spacer" disabled={busy}>{busy ? t("working") : t("save")}</button>
              <button type="button" onclick={back}>{t("cancel")}</button>
            </div>
          </form>
        {:else if view === "generator"}
          <div class="pad stack">
            <output class="genout" aria-live="polite">{generated}</output>
            <span class="small muted">{t("gen.bits", { bits: entropy })}</span>
            <fieldset class="seg">
              <legend class="sr-only">{t("gen.title")}</legend>
              <label>
                <input
                  type="radio"
                  name="gen-kind"
                  checked={!gen.passphrase}
                  onchange={() => {
                    gen.passphrase = false;
                    regenerate();
                  }}
                />{t("password")}
              </label>
              <label>
                <input
                  type="radio"
                  name="gen-kind"
                  checked={gen.passphrase}
                  onchange={() => {
                    gen.passphrase = true;
                    regenerate();
                  }}
                />{t("gen.passphrase")}
              </label>
            </fieldset>
            {#if gen.passphrase}
              <label class="field">
                {t("gen.words")}: {gen.words}<input type="range" min="3" max="10" bind:value={gen.words} oninput={regenerate} />
              </label>
            {:else}
              <label class="field">
                {t("gen.length")}: {gen.length}<input type="range" min="8" max="64" bind:value={gen.length} oninput={regenerate} />
              </label>
              <label class="check"><input type="checkbox" bind:checked={gen.symbols} onchange={regenerate} />{t("gen.symbols")}</label>
            {/if}
            <label class="check"><input type="checkbox" bind:checked={gen.upper} onchange={regenerate} />{t("gen.uppercase")}</label>
            <label class="check"><input type="checkbox" bind:checked={gen.digits} onchange={regenerate} />{t("gen.digits")}</label>
            <div class="row">
              <button onclick={regenerate}><Icon name="refresh" size={14} />{t("gen.again")}</button>
              <button onclick={() => c(generated)}><Icon name="copy" size={14} />{t("copy")}</button>
              {#if genFor === "edit"}
                <button
                  class="primary spacer"
                  onclick={() => {
                    draft.password = generated;
                    revealDraft = true;
                    back();
                  }}
                >
                  {t("gen.use")}
                </button>
              {/if}
            </div>
          </div>
        {:else if view === "shared"}
          <div class="pad stack">
            {#if !shared.length}<p class="small muted" style="margin:0">{t("shared.none")}</p>{/if}
            {#each shared as v (v.id)}
              {@const o = owners[v.id]}
              <section class="card stack shared-vault" aria-labelledby="sv-{v.id}" data-testid="shared-vault">
                <div class="row">
                  <h2 id="sv-{v.id}" class="spacer ellipsis" style="margin:0">{v.name}</h2>
                  <span class="small row {v.verified ? 'ok' : 'warn'}">
                    <Icon name={v.verified ? "check" : "alert"} size={14} />{v.verified ? t("shared.verified") : t("shared.unverified")}
                  </span>
                </div>
                {#if o && !("error" in o)}<span class="small muted">{t("shared.by", { email: o.email })}</span>{/if}
                {#if !v.verified}
                  {#if !o}
                    <span class="small muted" aria-busy="true">{t("working")}</span>
                  {:else if "error" in o}
                    <p class="error small" role="alert" style="margin:0">{o.error}</p>
                  {:else}
                    <p class="small" style="margin:0">{t("shared.how", { email: o.email })}</p>
                    <p class="code safety" data-testid="owner-safety-number">{groupSafetyNumber(o.fingerprint)}</p>
                    <label class="check">
                      <input
                        type="checkbox"
                        checked={!!matched[v.id]}
                        onchange={(e) => {
                          matched[v.id] = e.currentTarget.checked;
                          if (matched[v.id]) mismatch[v.id] = false;
                        }}
                      />{t("owner.match")}
                    </label>
                    <div class="row">
                      <button class="primary" disabled={!matched[v.id] || busy} onclick={() => confirmVault(v.id)}>{t("confirm")}</button>
                      <button
                        class="danger"
                        onclick={() => {
                          matched[v.id] = false;
                          mismatch[v.id] = true;
                        }}
                      >
                        {t("owner.noMatch")}
                      </button>
                    </div>
                    {#if mismatch[v.id]}<p class="error small" role="alert" style="margin:0">
                        {t("owner.mismatch", { email: o.email })}
                      </p>{/if}
                  {/if}
                {/if}
              </section>
            {/each}
          </div>
        {:else if view === "settings"}
          <div class="pad stack">
            <h2>{t("settings.security")}</h2>
            <label class="field">
              {t("settings.autolock")}
              <select
                value={settings.autoLockMin}
                onchange={(e) => setSettings({ autoLockMin: Number(e.currentTarget.value) as Settings["autoLockMin"] })}
              >
                {#each AUTOLOCK as m (m)}<option value={m}>{t(`autolock.${m}` as Key)}</option>{/each}
              </select>
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={settings.lockOnSystemLock}
                onchange={(e) => setSettings({ lockOnSystemLock: e.currentTarget.checked })}
              />{t("settings.systemLock")}
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={settings.inlineMenu}
                onchange={(e) => setSettings({ inlineMenu: e.currentTarget.checked })}
              />{t("settings.inline")}
            </label>
            <label class="check">
              <input type="checkbox" checked={clipCheck} onchange={(e) => toggleClipCheck(e.currentTarget.checked)} />{t(
                "settings.clipCheck",
              )}
            </label>

            <section class="stack" aria-labelledby="pin-title" style="gap:.4rem" data-testid="pin-settings">
              <h3 id="pin-title" class="small" style="margin:0">{t("settings.pin")}</h3>
              <p class="small muted" style="margin:0">{t("settings.pinExplain")}</p>
              {#if pinOn && !pinEditing}
                <span class="small">{t("settings.pinIsOn")}</span>
                <div class="row">
                  <button type="button" onclick={() => (pinEditing = true)}>{t("settings.pinChange")}</button>
                  <button type="button" class="ghost" onclick={() => run(async () => (pinOn = await rpc<boolean>({ t: "pinDisable" })))}>
                    {t("settings.pinOff")}
                  </button>
                </div>
              {:else if pinOn !== null}
                <form class="stack" style="gap:.4rem" onsubmit={savePin}>
                  <label class="field">
                    {t("settings.pinNew")}
                    <input type="password" inputmode="numeric" maxlength="6" autocomplete="off" required bind:value={pinNew} />
                  </label>
                  <label class="field">
                    {t("settings.pinRepeat")}
                    <input type="password" inputmode="numeric" maxlength="6" autocomplete="off" required bind:value={pinRepeat} />
                  </label>
                  <label class="field">
                    {t("masterPassword")}
                    <input type="password" autocomplete="current-password" required bind:value={pinPw} />
                  </label>
                  {#if error && view === "settings"}<p class="error" role="alert">{error}</p>{/if}
                  <button class="primary" disabled={busy}>
                    {busy ? t("working") : pinOn ? t("settings.pinChange") : t("settings.pinOn")}
                  </button>
                </form>
              {/if}
            </section>

            <h2>{t("settings.appearance")}</h2>
            <label class="field">
              {t("settings.startView")}
              <select
                value={settings.startView}
                data-testid="start-view"
                onchange={(e) => setSettings({ startView: e.currentTarget.value as Settings["startView"] })}
              >
                {#each START_VIEWS as v (v)}<option value={v}>{t(`startView.${v}` as Key)}</option>{/each}
              </select>
            </label>
            <label class="field">
              {t("settings.theme")}
              <select value={settings.theme} onchange={(e) => setSettings({ theme: e.currentTarget.value as Settings["theme"] })}>
                {#each THEMES as th (th)}<option value={th}>{t(`theme.${th}` as Key)}</option>{/each}
              </select>
            </label>
            <fieldset class="seg">
              <legend class="field" style="margin-bottom:.2rem">{t("settings.mode")}</legend>
              {#each MODES as m (m)}
                <label>
                  <input type="radio" name="mode" checked={settings.mode === m} onchange={() => setSettings({ mode: m })} />{t(
                    `mode.${m}` as Key,
                  )}
                </label>
              {/each}
            </fieldset>
            <label class="field">
              {t("settings.lang")}
              <select value={settings.lang} onchange={(e) => setSettings({ lang: e.currentTarget.value as Settings["lang"] })}>
                {#each LANGS as l (l)}<option value={l}>{t(`lang.${l}` as Key)}</option>{/each}
              </select>
            </label>

            <h2>{t("settings.account")}</h2>
            <span class="small">{t("settings.signedInAs", { email: status.email })}</span>
            <section class="stack" aria-labelledby="my-safety-title" style="gap:.3rem">
              <h3 id="my-safety-title" class="small" style="margin:0">{t("settings.safetyNumber")}</h3>
              <p class="code safety" data-testid="my-safety-number" aria-busy={!mySafety}>{mySafety || t("working")}</p>
              <p class="small muted" style="margin:0">{t("settings.safetyExplain")}</p>
            </section>
            {#if shared.length}
              <div class="row"><button onclick={openShared}><Icon name="user" size={14} />{t("shared.title")}</button></div>
            {/if}
            <div class="row">
              <button onclick={() => status && "baseUrl" in status && chrome.tabs.create({ url: status.baseUrl })}>
                <Icon name="external" size={14} />{t("openVault")}
              </button>
              <button class="danger" onclick={logout}>
                <Icon name="logout" size={14} />{logoutArmed ? t("logoutConfirm") : t("logout")}
              </button>
            </div>
          </div>
        {/if}
      </div>

      {#if view === "list" || view === "codes"}
        <footer class="footer">
          <button
            class="sm"
            title={t("newAlias.title")}
            onclick={() => run(async () => c(await rpc<string>({ t: "createAlias", tabUrl })))}
          >
            <Icon name="mail" size={14} />{t("newAlias")}
          </button>
          <span class="spacer"></span>
          <button
            class="icon"
            class:spin={syncing}
            aria-label={t("sync.now")}
            title={`${t("sync.now")} · ${syncLabel}`}
            data-testid="sync"
            disabled={syncing}
            onclick={() => run(syncList)}
          >
            <Icon name="refresh" />
          </button>
          <button
            class="icon"
            aria-label={t("openVault")}
            title={t("openVault")}
            onclick={() => status && "baseUrl" in status && chrome.tabs.create({ url: status.baseUrl })}
          >
            <Icon name="external" />
          </button>
        </footer>
      {/if}
    {/if}
  </div>
{/key}
