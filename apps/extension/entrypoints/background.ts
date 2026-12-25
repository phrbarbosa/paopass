/**
 * Background service worker: the only context that holds keys. The popup, the inline menu
 * iframe and content scripts talk to it through messages (lib/messages.ts); content scripts
 * never receive secrets except a fill payload for a frame whose origin matches the item, sent
 * after a user action and only when lib/policy.ts allows it.
 *
 * MV3 may suspend this worker at any time. While unlocked, the raw Account Key is kept in
 * chrome.storage.session (memory-only, cleared when the browser closes, and restricted to
 * TRUSTED_CONTEXTS so content scripts cannot read it) so the session can be resumed.
 */
import {
  ApiError,
  LockedDevice,
  b64u,
  fromB64u,
  login,
  loginMatches,
  publicKeyFingerprint,
  loginRelated,
  savedDomains,
  parseTotp,
  randomBytes,
  registrableDomain,
  totp,
  VaultUnverifiedError,
  type CardItem,
  type DecryptedItem,
  type IdentityItem,
  type ItemPayload,
  type LoginItem,
  type LoginUrl,
  type Session,
  authenticatorEntries,
  matchesAuthenticator,
} from "@paopass/core";
import { cardExpiry, type FieldKey, type MenuKind } from "../lib/fields.ts";
import { CLIP_CLEAR_MS, copySecret, onClipAlarm } from "../lib/clipboard-bg.ts";
import {
  isContentRequest,
  isInlineRequest,
  isPopupRequest,
  type ConfirmInfo,
  type ContentCommand,
  type ContentRequest,
  type FillResult,
  type FillValues,
  type InlineFillResult,
  type InlineItem,
  type InlineKind,
  type InlineRequest,
  type InlineState,
  type ItemSummary,
  type CodeEntry,
  type LinkResult,
  type LoginDraft,
  type LoginResult,
  type PendingSave,
  type PinResult,
  type SyncState,
  type PopupRequest,
  type ProbeResult,
  type Reply,
  type SharedVault,
  type Status,
  type VaultOwner,
} from "../lib/messages.ts";
import { BAKED_SERVER } from "../lib/baked.ts";
import { challengeAllowed } from "../lib/challenge.ts";
import { displayText, displayUsername, olderThan, sanitizeInstanceName } from "../lib/instance.ts";
import { loginValues, rowText, totpCode } from "../lib/item-values.ts";
import { makePlatform, normalizeServer } from "../lib/platform.ts";
import {
  admitSubmit,
  allowedWith,
  fillDecision,
  fillDecisionNoSite,
  linkPlan,
  pickFillFrame,
  updateTarget,
  type FillDecision,
} from "../lib/policy.ts";
import { DEFAULT_SETTINGS, loadSettings, parseSettings, type Settings } from "../lib/settings.ts";
import { othersSharedVaults } from "../lib/shared-vaults.ts";

/** Errors shown to the user travel as i18n keys (lib/i18n.ts). */
const fail = (key: string): never => {
  throw new Error(key);
};

class NeedsTwoFactor extends Error {
  constructor(readonly invalid: boolean) {
    super("two-factor code required");
  }
}

/** The server asks for a bot check the popup must show (state-driven, like the second factor). */
class NeedsChallenge extends Error {
  constructor(readonly challenge: { origin: string; action: string }) {
    super("bot check required");
  }
}

/** Bot-check errors from the server, as i18n keys (the server's text is English only). */
const CHALLENGE_ERRORS: Record<string, string> = {
  challenge_failed: "err.challengeFailed",
  challenge_unavailable: "err.challengeUnavailable",
  challenge_required: "err.challengeFailed",
};

/**
 * Saving into a shared vault whose owner isn't verified on this device (the core refuses it) gets
 * its own message: the person compares safety numbers in the popup's "Shared vaults" view first.
 */
function replyError(e: unknown): string {
  if (vaultUnverified(e)) return "err.vaultUnverified";
  if (e instanceof ApiError) return e.message;
  return String((e as Error)?.message ?? e);
}

function vaultUnverified(e: unknown): boolean {
  return e instanceof VaultUnverifiedError || (e instanceof ApiError && e.code === "vault_unverified");
}

interface InlineSession {
  tabId: number;
  /** Frame whose content script opened the menu (the frame that will be filled). */
  frameId: number;
  origin: string;
  kind: InlineKind;
  email: boolean;
  /** Frame id of our inline.html iframe, bound on its first `inline.hello`. */
  iframeId?: number;
  /** Card / identity: keys of the visible fields near the focused one; nothing else is sent. */
  fields?: FieldKey[];
  createdAt: number;
}

interface StoredPending extends PendingSave {
  at: number;
}

interface FrameInfo {
  frameId: number;
  parentFrameId: number;
  url: string;
}

type SenderKind = "popup" | "inline" | "offscreen" | "content" | "unknown";

const INLINE_TTL = 10 * 60_000;
const PROMPT_TTL = 3 * 60_000;

/**
 * Who sent a message, from browser-provided fields only. Extension pages have our own scheme;
 * which page it is comes from the path (popup.html is not web-accessible, so a web page cannot
 * frame it; inline.html is, but it gets only the token-bound inline API).
 */
function classify(sender: chrome.runtime.MessageSender): SenderKind {
  if (sender.id !== chrome.runtime.id || !sender.url) return "unknown";
  let url: URL;
  try {
    url = new URL(sender.url);
  } catch {
    return "unknown";
  }
  if (url.protocol === "chrome-extension:" || url.protocol === "moz-extension:") {
    if (url.pathname === "/popup.html") return "popup";
    if (url.pathname === "/inline.html") return sender.tab?.id !== undefined && sender.frameId !== undefined ? "inline" : "unknown";
    if (url.pathname === "/offscreen.html") return "offscreen";
    return "unknown";
  }
  if (sender.tab?.id !== undefined && sender.frameId !== undefined && (url.protocol === "https:" || url.protocol === "http:"))
    return "content";
  return "unknown";
}

function compact(v: Record<string, string | undefined>): FillValues {
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")) as FillValues;
}

function hostOf(u: string): string {
  try {
    return new URL(u).hostname;
  } catch {
    return "";
  }
}

export default defineBackground({
  type: "module",
  main() {
    // Explicit, even though it is Chrome's default: content scripts must never see the AK.
    void chrome.storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});

    let session: Session | null = null;
    let resuming: Promise<void> | null = null;
    let settings: Settings = DEFAULT_SETTINGS;
    const settingsReady = loadSettings().then((s) => applySettings(s));

    // ------------------------------------------------------------ storage.session-backed maps

    // Loaded once per worker lifetime and mutated in memory (synchronously after the load), then
    // written through, so concurrent handlers never lose each other's updates.
    const maps = new Map<string, Promise<Record<string, unknown>>>();
    type MapKey = "pending" | "inline" | "submits";
    function getMap<T>(key: MapKey): Promise<Record<string, T>> {
      let m = maps.get(key);
      if (!m) {
        m = chrome.storage.session.get(key).then((r) => (r[key] as Record<string, unknown> | undefined) ?? {});
        maps.set(key, m);
      }
      return m as Promise<Record<string, T>>;
    }
    async function setMap(key: MapKey, v: Record<string, unknown>) {
      await chrome.storage.session.set({ [key]: v });
    }

    async function getPending(tabId: number): Promise<StoredPending | undefined> {
      return (await getMap<StoredPending>("pending"))[tabId];
    }
    async function setPending(tabId: number, p: StoredPending | undefined) {
      const all = await getMap<StoredPending>("pending");
      if (p) all[tabId] = p;
      else delete all[tabId];
      await setMap("pending", all);
      if (!p) await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    }

    // ------------------------------------------------------------ settings, auto-lock

    function applySettings(s: Settings) {
      settings = s;
      // Idle = no input for the auto-lock period (min 15 s per the API); "never" keeps 1 h for system-lock events.
      chrome.idle?.setDetectionInterval(Math.max(15, (s.autoLockMin || 60) * 60));
      if (session) touch();
    }
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && ch.settings) applySettings(parseSettings(ch.settings.newValue));
    });

    chrome.idle?.onStateChanged.addListener((state) => {
      if (state === "locked" && settings.lockOnSystemLock) void lock();
      else if (state === "idle" && settings.autoLockMin !== 0) void lock();
    });

    function touch() {
      if (settings.autoLockMin === 0) void chrome.alarms.clear("autolock");
      else void chrome.alarms.create("autolock", { delayInMinutes: settings.autoLockMin });
    }
    chrome.alarms.onAlarm.addListener((a) => {
      if (a.name === "autolock") void lock();
      else if (a.name === "sync") void ensureResumed().then(() => syncNow(30_000));
      else onClipAlarm(a.name);
    });

    // ------------------------------------------------------------ sync with the vault
    // Live: the same WebSocket hint the web vault uses (it also keeps the worker awake on
    // Chrome). Backup: an alarm, since the browser may still stop the worker. And before
    // showing items in a page, when the last sync is not recent.

    let lastSync = 0;
    let lastSyncError: string | undefined;

    /** Pull changes; waits at most `maxWaitMs` (the sync itself carries on). */
    async function syncNow(maxWaitMs: number): Promise<void> {
      const s = session;
      if (!s) return;
      const run = s.sync().then(
        () => {
          lastSync = Date.now();
          lastSyncError = undefined;
        },
        (e: unknown) => {
          lastSyncError = e instanceof ApiError ? e.code : "network";
        },
      );
      await Promise.race([run, new Promise((r) => setTimeout(r, maxWaitMs))]);
    }

    function startSync(s: Session) {
      lastSync = 0;
      s.startRealtime();
      void chrome.alarms.create("sync", { periodInMinutes: 1 });
      void syncNow(30_000);
    }

    // ------------------------------------------------------------ session

    async function baseUrl(): Promise<string | undefined> {
      return (await chrome.storage.local.get("server")).server as string | undefined;
    }

    async function platform() {
      const url = await baseUrl();
      if (!url) throw new Error("server not configured");
      return makePlatform(url, () => void lock());
    }

    async function ensureResumed(): Promise<void> {
      if (session) return;
      resuming ??= (async () => {
        const { ak } = await chrome.storage.session.get<{ ak?: string }>("ak");
        if (!ak) return;
        const locked = await LockedDevice.restore(await platform());
        if (!locked) return;
        session = await locked.resume(fromB64u(ak));
        startSync(session);
      })().finally(() => (resuming = null));
      await resuming;
    }

    async function onUnlocked(s: Session, akRaw: Uint8Array) {
      session = s;
      startSync(s);
      await chrome.storage.session.set({ ak: b64u(akRaw) });
      akRaw.fill(0);
      await settingsReady;
      touch();
    }

    async function lock() {
      session?.lock();
      session = null;
      const tabs = Object.keys(await getMap("pending")).map(Number);
      maps.clear();
      await chrome.storage.session.remove(["ak", "pending", "inline", "submits"]);
      for (const tabId of tabs) await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
      await chrome.alarms.clear("autolock");
      await chrome.alarms.clear("sync");
      await chrome.action.setBadgeText({ text: "" }).catch(() => {});
    }

    /** Name and oldest supported client of the instance (GET /api/v1/instance), cached for an hour. */
    async function instanceInfo(url: string): Promise<{ name?: string; outdated?: true }> {
      type Cached = { origin: string; name?: string; minClient?: string; checkedAt: number };
      const { instance } = await chrome.storage.local.get<{ instance?: Cached }>("instance");
      const fresh = instance?.origin === url && Date.now() - instance.checkedAt < 3_600_000;
      if (!fresh) {
        // Optional endpoint: a 404 (older server) or network error just means "no name".
        void fetch(`${url}/api/v1/instance`, { credentials: "omit", cache: "no-store", redirect: "error" })
          .then(async (r) => (r.ok ? ((await r.json()) as { name?: unknown; minClient?: unknown }) : {}))
          .catch(() => ({}) as { name?: unknown; minClient?: unknown })
          .then((d) =>
            chrome.storage.local.set({
              instance: {
                origin: url,
                name: sanitizeInstanceName(d.name),
                minClient: typeof d.minClient === "string" ? d.minClient.slice(0, 32) : undefined,
                checkedAt: Date.now(),
              },
            }),
          );
      }
      if (instance?.origin !== url) return {};
      return {
        ...(instance.name ? { name: instance.name } : {}),
        ...(olderThan(chrome.runtime.getManifest().version, instance.minClient) ? { outdated: true as const } : {}),
      };
    }

    async function status(): Promise<Status> {
      const url = await baseUrl();
      if (!url) return { state: "setup" };
      const info = await instanceInfo(url);
      const extra = { ...(info.name ? { instanceName: info.name } : {}), ...(info.outdated ? { outdated: true as const } : {}) };
      await ensureResumed();
      if (session) {
        return { state: "unlocked", baseUrl: url, email: session.email, ...extra };
      }
      const locked = await LockedDevice.restore(await platform());
      return locked
        ? { state: "locked", baseUrl: url, email: locked.email, ...extra, ...(locked.hasPin ? { pin: true as const } : {}) }
        : { state: "login", baseUrl: url, ...extra };
    }

    /**
     * The unlocked session, for a user action in extension UI (popup, inline menu choice,
     * shortcut): it restarts the auto-lock timer. Anything a web page can trigger on its own
     * (content-script messages, the inline menu loading) must use `session` directly, so a
     * page cannot keep the vault unlocked.
     */
    function need(): Session {
      if (!session) fail("err.locked");
      touch();
      return session!;
    }

    function personalVault(s: Session): string {
      return s.personalVaultId ?? fail("err.personalVault");
    }

    function live(s: Session): DecryptedItem[] {
      return s.items().filter((i) => !i.trashed);
    }

    function summary(id: string, p: ItemPayload, tabUrl?: string, sharedVault?: string): ItemSummary {
      return {
        id,
        type: p.type,
        ...rowText(p),
        favorite: !!p.favorite,
        matches: !!tabUrl && p.type === "login" && loginMatches(p, tabUrl),
        related: !!tabUrl && p.type === "login" && loginRelated(p, tabUrl),
        hasTotp: p.type === "login" && !!p.totp,
        ...(sharedVault ? { sharedVault } : {}),
      };
    }

    function canWriteVault(s: Session, vaultId: string): boolean {
      const v = s.vaults().find((x) => x.id === vaultId);
      return !!v && v.role !== "read" && v.verified !== false;
    }

    /** The authenticator view: codes computed here, so the popup never sees a TOTP secret. */
    async function codeEntries(s: Session, q?: string): Promise<CodeEntry[]> {
      const now = Date.now();
      const rows = authenticatorEntries(s.items()).filter((e) => matchesAuthenticator(e, q ?? ""));
      return Promise.all(
        rows.map(async (e): Promise<CodeEntry> => {
          let code = "";
          let remaining = 0;
          let period = 30;
          try {
            const p = parseTotp(e.uri);
            ({ code, remaining } = await totp(p, now));
            period = p.period;
          } catch {
            /* invalid setup: shown as such */
          }
          return {
            id: e.itemId,
            key: e.key,
            title: displayText(e.title, 80),
            subtitle: displayText(e.subtitle, 80),
            code,
            remaining,
            period,
            favorite: e.favorite,
            canPin: canWriteVault(s, e.vaultId),
          };
        }),
      );
    }

    // ------------------------------------------------------------ filling

    async function frames(tabId: number): Promise<FrameInfo[]> {
      const all = await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null);
      if (all?.length) return all.map((f) => ({ frameId: f.frameId, parentFrameId: f.parentFrameId, url: f.url }));
      const tab = await chrome.tabs.get(tabId);
      return [{ frameId: 0, parentFrameId: -1, url: tab.url ?? "" }];
    }

    async function frameUrl(tabId: number, frameId: number): Promise<string | undefined> {
      return (await chrome.webNavigation.getFrame({ tabId, frameId }).catch(() => null))?.url;
    }

    async function sendFill(tabId: number, frame: FrameInfo, mode: MenuKind, values: FillValues, token?: string): Promise<boolean> {
      const cmd: ContentCommand = { t: "fill", expectedOrigin: new URL(frame.url).origin, mode, values, ...(token ? { token } : {}) };
      const r = (await chrome.tabs.sendMessage(tabId, cmd, { frameId: frame.frameId }).catch(() => null)) as { filled?: boolean } | null;
      return !!r?.filled;
    }

    function confirmInfo(d: FillDecision, frame: string, top: string | undefined): ConfirmInfo {
      return { reason: "confirm" in d ? d.confirm : "crossSite", frameHost: hostOf(frame), topHost: hostOf(top ?? frame) };
    }

    async function probe(tabId: number, frameId: number): Promise<ProbeResult> {
      const r = (await chrome.tabs.sendMessage(tabId, { t: "probe" } satisfies ContentCommand, { frameId }).catch(() => null)) as
        Partial<ProbeResult> | null | undefined;
      return { hasLogin: r?.hasLogin === true, focused: r?.focused === true };
    }

    /**
     * Popup / shortcut: fill ONE frame of the tab that the policy allows — the one whose focused
     * field is a login field, else the top frame, else the first frame with a login form —
     * never every allowed frame at once.
     */
    async function fillTab(id: string, tabId: number, confirm: boolean): Promise<FillResult> {
      const s = need();
      const it = s.item(id);
      if (!it || it.payload.type !== "login") return fail("err.notLogin");
      const p = it.payload;
      const all = await frames(tabId);
      const top = all.find((f) => f.frameId === 0)?.url;
      const decided = all
        .map((f) => ({ f, d: fillDecision({ frameUrl: f.url, topUrl: top, isTop: f.frameId === 0, matches: loginMatches(p, f.url) }) }))
        .sort((a, b) => a.f.frameId - b.f.frameId);
      const allowed = decided.filter((x) => x.d.allow);
      const confirmable = decided.filter((x) => "confirm" in x.d);
      if (!allowed.length && !confirmable.length) return fail("err.notForSite");
      if (!allowed.length && !confirm) return { confirm: confirmInfo(confirmable[0]!.d, confirmable[0]!.f.url, top) };
      const targets = allowed.length ? allowed : confirmable.filter((x) => allowedWith(x.d, confirm));
      const probed = await Promise.all(targets.map(async ({ f }) => ({ f, frameId: f.frameId, ...(await probe(tabId, f.frameId)) })));
      const target = pickFillFrame(probed);
      if (!target) return fail("err.noForm");
      const filled = await sendFill(tabId, target.f, "login", await loginValues(p));
      return filled ? true : fail("err.noForm");
    }

    /** Name of the shared vault an item is in, or undefined for the personal vault. */
    function sharedVaultName(s: Session, vaultId: string): string | undefined {
      const v = s.vaults().find((x) => x.id === vaultId);
      return v && v.kind === "shared" ? v.name : undefined;
    }

    /**
     * "Use here" (lib/policy.ts `linkPlan`): always asks first, then links the tab's host only,
     * and only while the tab is still on the origin the person confirmed.
     */
    async function linkSite(id: string, tabId: number, confirmOrigin?: string): Promise<LinkResult> {
      const s = need();
      const cur = s.items().find((i) => i.id === id && !i.trashed);
      if (cur?.payload.type !== "login") return fail("err.notLogin");
      const p = cur.payload;
      // The URL comes from the browser, not from the popup's message.
      const pageUrl = (await chrome.tabs.get(tabId).catch(() => null))?.url;
      const vault = sharedVaultName(s, cur.vaultId);
      const plan = linkPlan({
        pageUrl,
        matches: !!pageUrl && loginMatches(p, pageUrl),
        saved: savedDomains(p),
        ...(vault ? { vault } : {}),
        ...(confirmOrigin !== undefined ? { confirmOrigin } : {}),
      });
      if ("error" in plan) return fail(plan.error);
      if (!("add" in plan)) return plan;
      const url: LoginUrl = plan.add;
      await s.updateItem(id, { ...p, urls: [...(p.urls ?? []), url], updatedAt: Date.now() });
      return { linked: true };
    }

    /** Owner of a shared vault someone else owns, with the safety number this device verifies it with. */
    async function vaultOwner(s: Session, vaultId: string): Promise<VaultOwner> {
      if (!othersSharedVaults(s.vaults(), s.userId).some((v) => v.id === vaultId)) return fail("err.ownerCheck");
      const o = await s.vaultOwner(vaultId).catch(() => fail("err.ownerCheck"));
      return { email: o.email, fingerprint: o.fingerprint, verified: o.confirmed };
    }

    /**
     * The person compared the number the popup showed with the owner, and it matched. The core
     * refuses it unless that is still the number of the keys this device verifies the vault with.
     */
    async function confirmOwner(s: Session, vaultId: string, fingerprint: string): Promise<VaultOwner> {
      await vaultOwner(s, vaultId);
      await s.confirmOwner(vaultId, fingerprint).catch(() => fail("err.ownerChanged"));
      return vaultOwner(s, vaultId);
    }

    function cardValues(c: CardItem): FillValues {
      const exp = cardExpiry(c.expMonth, c.expYear);
      return compact({
        "cc-name": c.cardholder,
        "cc-number": c.number?.replace(/\s+/g, ""),
        "cc-exp": exp ? `${exp.mm}/${exp.yy}` : undefined,
        "cc-exp-month": exp?.mm,
        "cc-exp-year": exp?.yyyy,
        "cc-csc": c.cvv,
        "cc-type": c.brand,
      });
    }

    function identityValues(i: IdentityItem): FillValues {
      const name = i.fullName ?? ([i.firstName, i.middleName, i.lastName].filter(Boolean).join(" ") || undefined);
      return compact({
        name,
        "given-name": i.firstName,
        "additional-name": i.middleName,
        "family-name": i.lastName,
        email: i.email,
        tel: i.phone,
        organization: i.company,
        "street-address": [i.address1, i.address2].filter(Boolean).join("\n") || undefined,
        "address-line1": i.address1,
        "address-line2": i.address2,
        "address-level2": i.city,
        "address-level1": i.state,
        "postal-code": i.postalCode,
        "country-name": i.country,
        bday: i.birthdate,
      });
    }

    // ------------------------------------------------------------ inline sessions

    async function inlineSessions() {
      const all = await getMap<InlineSession>("inline");
      const now = Date.now();
      for (const [k, v] of Object.entries(all)) if (now - v.createdAt > INLINE_TTL) delete all[k];
      return all;
    }

    /** The session for a token, checked against the browser-provided sender of the iframe. */
    async function inlineSession(token: string, sender: chrome.runtime.MessageSender, bind = false): Promise<InlineSession> {
      const all = await inlineSessions();
      const s = all[token];
      if (!s || sender.tab?.id !== s.tabId || sender.frameId === undefined) return fail("err.expired");
      if (bind) {
        if (s.iframeId !== undefined && s.iframeId !== sender.frameId) return fail("err.expired");
        // Our iframe must be a direct child of the frame whose content script asked for it.
        // (The token itself is the main guarantee: it only ever reaches the extension origin.)
        const f = await chrome.webNavigation.getFrame({ tabId: s.tabId, frameId: sender.frameId }).catch(() => null);
        if (f && f.parentFrameId !== s.frameId) return fail("err.expired");
        s.iframeId = sender.frameId;
        await setMap("inline", all);
      } else if (s.iframeId !== sender.frameId) return fail("err.expired");
      return s;
    }

    async function dropInline(token: string) {
      const all = await getMap<InlineSession>("inline");
      if (!all[token]) return;
      delete all[token];
      await setMap("inline", all);
    }

    async function toContent(s: InlineSession, cmd: ContentCommand) {
      await chrome.tabs.sendMessage(s.tabId, cmd, { frameId: s.frameId }).catch(() => {});
    }

    /** The URL of the session's frame now; the session dies if the frame navigated away. */
    async function sessionFrame(s: InlineSession): Promise<{ frame: FrameInfo; top: string | undefined }> {
      const url = await frameUrl(s.tabId, s.frameId);
      if (!url || new URL(url).origin !== s.origin) return fail("err.expired");
      const top = s.frameId === 0 ? url : await frameUrl(s.tabId, 0);
      return { frame: { frameId: s.frameId, parentFrameId: -1, url }, top };
    }

    /** Card / identity values restricted to the fields the menu listed (nothing else leaves). */
    function planned(p: CardItem | IdentityItem, fields: readonly FieldKey[] | undefined): FillValues {
      const all = p.type === "card" ? cardValues(p) : identityValues(p);
      return Object.fromEntries(Object.entries(all).filter(([k]) => fields?.includes(k as FieldKey))) as FillValues;
    }

    function inlineItems(sess: Session, kind: InlineKind, url: string, fields?: readonly FieldKey[]): InlineItem[] {
      const pick = (i: DecryptedItem): InlineItem => ({
        id: i.id,
        type: i.payload.type,
        ...rowText(i.payload),
        ...(i.payload.type === "card" || i.payload.type === "identity"
          ? { fills: fields?.filter((k) => k in planned(i.payload as CardItem | IdentityItem, fields)) ?? [] }
          : {}),
      });
      const items = live(sess);
      const byTitle = (a: DecryptedItem, b: DecryptedItem) =>
        Number(!!b.payload.favorite) - Number(!!a.payload.favorite) || a.payload.title.localeCompare(b.payload.title);
      switch (kind) {
        case "login":
        case "signup":
          return items
            .filter((i) => i.payload.type === "login" && loginMatches(i.payload, url))
            .sort(byTitle)
            .slice(0, 50)
            .map(pick);
        case "otp":
          return items
            .filter((i) => i.payload.type === "login" && !!i.payload.totp && loginMatches(i.payload, url))
            .sort(byTitle)
            .map(pick);
        case "card":
          return items
            .filter((i) => i.payload.type === "card")
            .sort(byTitle)
            .slice(0, 50)
            .map(pick);
        case "identity":
          return items
            .filter((i) => i.payload.type === "identity")
            .sort(byTitle)
            .slice(0, 50)
            .map(pick);
        case "save":
          return [];
      }
    }

    /**
     * The toolbar popup, or the same page as a small window when the browser can't open it (no
     * focused window, older Firefox). The window gets the page's tab, so the popup still knows
     * which page it is for (matches, fill, "Use here", the waiting save).
     */
    async function openPopup(tabId?: number) {
      const ok = await chrome.action
        .openPopup?.()
        .then(() => true)
        .catch(() => false);
      if (!ok)
        await chrome.windows.create({
          url: chrome.runtime.getURL(tabId !== undefined ? `/popup.html?tab=${tabId}` : "/popup.html"),
          type: "popup",
          width: 400,
          height: 600,
        });
    }

    async function handleInline(m: InlineRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
      const s = await inlineSession(m.token, sender, m.t === "inline.hello");
      switch (m.t) {
        case "inline.hello": {
          // The page decides when a menu loads, so this must not restart the auto-lock timer.
          const { frame } = await sessionFrame(s);
          const host = hostOf(frame.url);
          await ensureResumed();
          if (!session) return { kind: s.kind, host, locked: true } satisfies InlineState;
          if (Date.now() - lastSync > 30_000) await syncNow(1500); // an edit in the web vault a moment ago
          const items = inlineItems(session, s.kind, frame.url, s.fields);
          const state: InlineState = { kind: s.kind, host, locked: false, items, email: s.email };
          if (s.kind === "save") {
            const p = await getPending(s.tabId);
            // The username comes from the page: shown as plain, short data.
            if (p)
              state.save = {
                host: hostOf(p.url),
                username: displayUsername(p.username),
                update: !!p.existingId,
                ...(p.vault ? { vault: sanitizeInstanceName(p.vault) } : {}),
                ...(p.refused ? { refused: true as const } : {}),
              };
          }
          return state;
        }
        case "inline.fill": {
          const sess = need();
          const it = sess.item(m.id);
          if (!it || it.trashed) return fail("err.expired");
          const { frame, top } = await sessionFrame(s);
          const p = it.payload;
          let d: FillDecision;
          let mode: MenuKind;
          let values: FillValues;
          if (p.type === "login") {
            d = fillDecision({ frameUrl: frame.url, topUrl: top, isTop: s.frameId === 0, matches: loginMatches(p, frame.url) });
            if (s.kind === "otp") {
              const code = await totpCode(p);
              if (!code) return fail("err.noTotp");
              mode = "otp";
              values = { "one-time-code": code };
            } else {
              mode = "login";
              values = await loginValues(p);
            }
          } else if (p.type === "card" || p.type === "identity") {
            d = fillDecisionNoSite({ frameUrl: frame.url, topUrl: top, isTop: s.frameId === 0 });
            mode = p.type;
            values = planned(p, s.fields);
            if (!Object.keys(values).length) return fail("err.noForm");
          } else return fail("err.notLogin");
          if (!allowedWith(d, !!m.confirm)) {
            if ("confirm" in d) return { filled: false, confirm: confirmInfo(d, frame.url, top) } satisfies InlineFillResult;
            return fail("err.notForSite");
          }
          const filled = await sendFill(s.tabId, frame, mode, values, m.token);
          await dropInline(m.token);
          return filled ? ({ filled: true } satisfies InlineFillResult) : fail("err.noForm");
        }
        case "inline.fillPassword": {
          const { frame } = await sessionFrame(s);
          const filled = await sendFill(s.tabId, frame, "signup", { "new-password": m.password }, m.token);
          await dropInline(m.token);
          return filled ? { filled: true } : fail("err.noForm");
        }
        case "inline.alias": {
          const sess = need();
          const { frame } = await sessionFrame(s);
          const address = await newAlias(sess, frame.url);
          const filled = await sendFill(s.tabId, frame, "signup", { email: address }, m.token);
          await dropInline(m.token);
          return { filled, address };
        }
        case "inline.save": {
          if (m.action === "save") await savePending(s.tabId);
          else if (m.action === "personal") await savePendingPersonal(s.tabId);
          else if (m.action === "never") await neverPending(s.tabId);
          else await setPending(s.tabId, undefined);
          await toContent(s, { t: "inline.close", token: m.token });
          await dropInline(m.token);
          return true;
        }
        case "inline.unlock":
          await toContent(s, { t: "inline.close", token: m.token });
          await dropInline(m.token);
          await openPopup(s.tabId);
          return true;
        case "inline.resize":
          await toContent(s, { t: "inline.resize", token: m.token, height: m.height });
          return true;
        case "inline.close":
          await toContent(s, { t: "inline.close", token: m.token });
          await dropInline(m.token);
          return true;
      }
    }

    // ------------------------------------------------------------ saving

    async function neverList(): Promise<string[]> {
      const { neverSave } = await chrome.storage.local.get<{ neverSave?: string[] }>("neverSave");
      return Array.isArray(neverSave) ? neverSave : [];
    }

    async function savePending(tabId: number) {
      const s = need();
      const ps = await getPending(tabId);
      if (!ps) return fail("err.nothingToSave");
      const existing = ps.existingId ? s.item(ps.existingId) : undefined;
      if (existing?.payload.type === "login") {
        try {
          await s.updateItem(existing.id, { ...existing.payload, password: ps.password, passwordUpdatedAt: Date.now() });
        } catch (e) {
          // Kept, marked: the popup offers the personal vault, and saves it once the owner is confirmed.
          if (vaultUnverified(e) && !ps.refused) await setPending(tabId, { ...ps, refused: true });
          throw e;
        }
      } else {
        const host = new URL(ps.url).hostname.replace(/^www\./, "");
        const now = Date.now();
        await s.createItem(personalVault(s), {
          type: "login",
          title: host,
          username: ps.username || undefined,
          password: ps.password,
          urls: [{ url: new URL(ps.url).origin }],
          createdAt: now,
          updatedAt: now,
        });
      }
      await setPending(tabId, undefined);
    }

    /**
     * A refused save into an unverified shared vault, kept instead as a new login in the personal
     * vault: comparing numbers takes a call, and the waiting password is gone when the extension
     * locks or the tab closes. It takes the shared login's title, and only those of its websites
     * that match the page the password was typed on: that vault isn't verified, so its other
     * websites are not trusted to receive this password.
     */
    async function savePendingPersonal(tabId: number) {
      const s = need();
      const ps = await getPending(tabId);
      if (!ps) return fail("err.nothingToSave");
      const existing = ps.existingId ? s.item(ps.existingId) : undefined;
      const ex = existing?.payload.type === "login" ? existing.payload : undefined;
      const urls = (ex?.urls ?? []).filter((u) => loginMatches({ ...ex!, urls: [u] }, ps.url)).map((u) => ({ ...u }));
      const now = Date.now();
      await s.createItem(personalVault(s), {
        type: "login",
        title: ex?.title || new URL(ps.url).hostname.replace(/^www\./, ""),
        username: ps.username || undefined,
        password: ps.password,
        urls: urls.length ? urls : [{ url: new URL(ps.url).origin }],
        createdAt: now,
        updatedAt: now,
      });
      await setPending(tabId, undefined);
    }

    async function neverPending(tabId: number) {
      const ps = await getPending(tabId);
      if (ps) {
        const origin = new URL(ps.url).origin;
        const list = await neverList();
        if (!list.includes(origin)) await chrome.storage.local.set({ neverSave: [...list, origin].slice(-500) });
      }
      await setPending(tabId, undefined);
    }

    async function newAlias(s: Session, tabUrl: string | undefined): Promise<string> {
      let prefix: string | undefined;
      try {
        prefix = tabUrl
          ? (registrableDomain(tabUrl) ?? "")
              .split(".")[0]
              ?.replace(/[^a-z0-9-]/g, "")
              .slice(0, 32) || undefined
          : undefined;
      } catch {
        prefix = undefined;
      }
      const r = await s.createAlias({
        mode: prefix ? "custom" : "random",
        prefix,
        note: tabUrl ? `Created on ${hostOf(tabUrl)}` : undefined,
      });
      return r.address;
    }

    function itemUrl(u: string | undefined): string | undefined {
      const v = u?.trim();
      if (!v) return undefined;
      try {
        const url = new URL(v.includes("://") ? v : `https://${v}`);
        if (url.protocol !== "https:" && url.protocol !== "http:") return fail("err.badUrl");
        return url.href;
      } catch {
        return fail("err.badUrl");
      }
    }

    function checkTotp(v: string | undefined): string | undefined {
      const s = v?.trim();
      if (!s) return undefined;
      try {
        parseTotp(s);
      } catch {
        return fail("err.badTotp");
      }
      return s;
    }

    function draftPayload(d: LoginDraft, cur?: LoginItem): LoginItem {
      const now = Date.now();
      const url = itemUrl(d.url);
      const keepEmail = !!cur && !cur.username && !!cur.email && d.username === cur.email;
      const rest = cur?.urls?.slice(1) ?? [];
      const first: LoginUrl | undefined = url ? { ...(cur?.urls?.[0] ?? {}), url } : undefined;
      if (first && d.match) {
        if (d.match === "domain") delete first.match;
        else first.match = d.match;
      }
      return {
        ...(cur ?? { type: "login", createdAt: now }),
        type: "login",
        title: d.title.trim(),
        username: keepEmail ? undefined : d.username?.trim() || undefined,
        password: d.password || undefined,
        urls: first ? [first, ...rest] : rest.length ? rest : undefined,
        totp: checkTotp(d.totp),
        note: d.note?.trim() || undefined,
        updatedAt: now,
        ...(cur && cur.password !== d.password ? { passwordUpdatedAt: now } : {}),
      };
    }

    // ------------------------------------------------------------ popup API

    async function handlePopup(m: PopupRequest): Promise<unknown> {
      switch (m.t) {
        case "status":
          return status();
        case "setServer": {
          let url: string;
          try {
            url = normalizeServer(m.url);
          } catch {
            return fail("err.https");
          }
          const res = await fetch(`${url}/api/v1/health`, { credentials: "omit" }).catch(() => null);
          if (!res?.ok) return fail("err.noServer");
          await chrome.storage.local.set({ server: url });
          await chrome.storage.local.remove("instance");
          return status();
        }
        case "login": {
          let used = false;
          let tokenUsed = false;
          let s: Session;
          const server = (await baseUrl()) ?? "";
          try {
            const p = await platform();
            // The popup shows the check and sends the login again with its token (single use);
            // only a challenge page on the server's own registrable domain is ever framed.
            p.challenge = async (req) => {
              if (!challengeAllowed(req.origin, server)) fail("err.challengeOrigin");
              if (m.challenge && !tokenUsed) {
                tokenUsed = true;
                return m.challenge;
              }
              throw new NeedsChallenge(req);
            };
            ({ session: s } = await login(p, {
              email: m.email,
              password: m.password,
              secretKey: m.secretKey,
              deviceName: deviceName(),
              // Driven by state: without a code we stop and tell the popup to ask for one; a
              // rejected code makes the SDK ask again, and we report it as invalid.
              twoFactorCode: async () => {
                if (!m.code) throw new NeedsTwoFactor(false);
                if (used) throw new NeedsTwoFactor(true);
                used = true;
                return m.code;
              },
            }));
          } catch (e) {
            if (e instanceof NeedsTwoFactor) return { done: false, twoFactor: true, invalid: e.invalid } satisfies LoginResult;
            if (e instanceof NeedsChallenge) return { done: false, challenge: e.challenge } satisfies LoginResult;
            if (e instanceof ApiError && e.code === "invalid_credentials") return fail("err.badLogin");
            if (e instanceof ApiError && CHALLENGE_ERRORS[e.code]) return fail(CHALLENGE_ERRORS[e.code]!);
            throw e;
          }
          // Re-derive the AK for resumable storage via local unlock (same password).
          const locked = (await LockedDevice.restore(await platform()))!;
          s.lock();
          const { session: s2, akRaw } = await locked.unlockKeepingKey(m.password);
          await onUnlocked(s2, akRaw);
          return { done: true, status: await status() } satisfies LoginResult;
        }
        case "unlock": {
          const locked = await LockedDevice.restore(await platform());
          if (!locked) return fail("err.locked");
          try {
            const { session: s, akRaw } = await locked.unlockKeepingKey(m.password);
            await onUnlocked(s, akRaw);
          } catch (e) {
            if (e instanceof ApiError && e.code === "invalid_credentials") return fail("err.wrongMaster");
            throw e;
          }
          return status();
        }
        case "unlockPin": {
          const locked = await LockedDevice.restore(await platform());
          if (!locked) return fail("err.locked");
          try {
            const { session: s, akRaw } = await locked.unlockWithPinKeepingKey(m.pin);
            await onUnlocked(s, akRaw);
          } catch (e) {
            if (e instanceof ApiError && e.code === "pin_wrong") {
              return { done: false, attemptsLeft: Number(e.body.attemptsLeft) || 0 } satisfies PinResult;
            }
            if (e instanceof ApiError && e.code === "invalid_pin") return fail("err.pinFormat");
            // Erased, signed out, a mismatched answer or no network: the master password takes over.
            const fallback =
              e instanceof ApiError
                ? e.code === "pin_unavailable"
                  ? e.body.erased
                    ? "err.pinErased"
                    : "err.pinGone"
                  : e.code === "pin_mismatch"
                    ? "err.pinMismatch"
                    : "err.pinOffline"
                : "err.pinOffline";
            return { done: false, fallback } satisfies PinResult;
          }
          return { done: true, status: await status() } satisfies PinResult;
        }
        case "sync": {
          need();
          await syncNow(m.wait ? 15_000 : 0);
          return { at: lastSync, ...(lastSyncError ? { error: lastSyncError } : {}) } satisfies SyncState;
        }
        case "pinState":
          return need().hasPin;
        case "pinEnable": {
          try {
            await need().enablePin(m.password, m.pin);
          } catch (e) {
            if (e instanceof ApiError && e.code === "invalid_credentials") return fail("err.wrongMaster");
            if (e instanceof ApiError && e.code === "invalid_pin")
              return fail(e.body.reason === "obvious" ? "err.pinObvious" : "err.pinFormat");
            throw e;
          }
          return true;
        }
        case "pinDisable":
          await need().disablePin();
          return false;
        case "lock":
          await lock();
          return status();
        case "logout": {
          await ensureResumed();
          if (session) await session.logout();
          else await (await LockedDevice.restore(await platform()))?.forget();
          await lock();
          return status();
        }
        case "list": {
          const s = need();
          const items = m.q ? s.search(m.q) : live(s);
          const shared = new Map(s.vaults().flatMap((v) => (v.kind === "shared" ? [[v.id, v.name] as const] : [])));
          return items
            .map((i) => summary(i.id, i.payload, m.tabUrl, shared.get(i.vaultId)))
            .sort(
              (a, b) =>
                Number(b.matches) - Number(a.matches) ||
                Number(b.related) - Number(a.related) ||
                Number(b.favorite) - Number(a.favorite) ||
                a.title.localeCompare(b.title),
            );
        }
        case "item":
          return need().item(m.id)?.payload ?? null;
        case "totp": {
          const p = need().item(m.id)?.payload;
          if (p?.type !== "login" || !p.totp) return fail("err.noTotp");
          return totp(parseTotp(p.totp));
        }
        case "codes":
          return codeEntries(need(), m.q);
        case "pinCode": {
          const s = need();
          const cur = s.item(m.id);
          if (!cur || cur.trashed) return fail("err.noTotp");
          if (!canWriteVault(s, cur.vaultId)) return fail("err.readOnly");
          await s.updateItem(m.id, { ...cur.payload, totpFavorite: m.on || undefined, updatedAt: Date.now() });
          return true;
        }
        case "fill":
          return fillTab(m.id, m.tabId, !!m.confirm);
        case "pendingSave": {
          const p = await getPending(m.tabId);
          return p
            ? ({
                url: p.url,
                username: p.username,
                password: p.password,
                existingId: p.existingId,
                vault: p.vault,
                ...(p.refused ? { refused: true as const } : {}),
              } satisfies PendingSave)
            : null;
        }
        case "savePendingPersonal":
          await savePendingPersonal(m.tabId);
          return true;
        case "dismissPending":
          await setPending(m.tabId, undefined);
          return true;
        case "neverPending":
          await neverPending(m.tabId);
          return true;
        case "savePending":
          await savePending(m.tabId);
          return true;
        case "linkSite":
          return linkSite(m.id, m.tabId, m.confirm);
        case "sharedVaults": {
          const s = need();
          return othersSharedVaults(s.vaults(), s.userId) satisfies SharedVault[];
        }
        case "mySafetyNumber": {
          // Computed here from this account's own public keys (unlocked on this device), so the
          // number a member reads out doesn't depend on code the server sends.
          const s = need();
          return publicKeyFingerprint(s.userId, s.publicKeys);
        }
        case "vaultOwner":
          return vaultOwner(need(), m.vaultId);
        case "confirmOwner":
          return confirmOwner(need(), m.vaultId, m.fingerprint);
        case "createAlias":
          return newAlias(need(), m.tabUrl);
        case "createLogin": {
          const s = need();
          return s.createItem(personalVault(s), draftPayload(m.draft));
        }
        case "updateLogin": {
          const s = need();
          const cur = s.item(m.id);
          if (cur?.payload.type !== "login") return fail("err.notLogin");
          await s.updateItem(m.id, draftPayload(m.draft, cur.payload));
          return m.id;
        }
        case "copy":
          await copySecret(m.text);
          return { clearsInMs: CLIP_CLEAR_MS };
        case "settings":
          await settingsReady;
          return settings;
        case "setSettings": {
          const next = parseSettings({ ...settings, ...m.patch });
          await chrome.storage.local.set({ settings: next });
          applySettings(next);
          return next;
        }
      }
    }

    // ------------------------------------------------------------ content scripts (untrusted)

    async function handleContent(m: ContentRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
      const tabId = sender.tab!.id!;
      const frameId = sender.frameId!;
      // Trust the browser-provided frame URL, never the message.
      const url = sender.url!;
      switch (m.t) {
        case "submitted": {
          await ensureResumed();
          if (!session) return false; // locked: we cannot compare, so don't prompt
          if ((await neverList()).includes(new URL(url).origin)) return false;
          // The vault's own sign-in is the master password: never offer to save it (and the
          // vault's CSP refuses to frame the prompt anyway).
          const server = await baseUrl();
          if (server && new URL(server).origin === new URL(url).origin) return false;
          // Each report is compared with the vault; limit them per tab so a page cannot turn
          // the "save?" offer into a fast password-guess oracle. Checked before comparing.
          const submits = await getMap<number[]>("submits");
          const admitted = admitSubmit(submits[tabId] ?? [], Date.now());
          submits[tabId] = admitted.times;
          await setMap("submits", submits);
          if (!admitted.ok) return false;
          // Personal-vault logins first (`updateTarget`): a shared-vault member could plant one.
          const kinds = new Map(session.vaults().map((v) => [v.id, v.kind]));
          const logins = live(session).filter((i) => i.payload.type === "login" && loginMatches(i.payload, url));
          const target = updateTarget(
            logins.map((i) => {
              const p = i.payload as LoginItem;
              return { id: i.id, shared: kinds.get(i.vaultId) === "shared", username: p.username ?? p.email ?? "", password: p.password };
            }),
            m.username,
          );
          const same = target ? logins.find((i) => i.id === target.id) : undefined;
          if (same && (same.payload as LoginItem).password === m.password) return false; // nothing new
          const vault = same ? sharedVaultName(session, same.vaultId) : undefined;
          await setPending(tabId, {
            url,
            username: m.username.slice(0, 256),
            password: m.password,
            existingId: same?.id,
            ...(vault ? { vault } : {}),
            at: Date.now(),
          });
          await chrome.action.setBadgeBackgroundColor({ tabId, color: "#a35f00" });
          await chrome.action.setBadgeText({ tabId, text: "+" });
          // SPA logins stay on the page: ask the top frame to show the prompt now. After a
          // navigation, the new page asks with `pendingPrompt`.
          if (settings.inlineMenu)
            await chrome.tabs.sendMessage(tabId, { t: "offerSave" } satisfies ContentCommand, { frameId: 0 }).catch(() => {});
          return true;
        }
        case "pendingPrompt": {
          if (frameId !== 0) return false;
          const p = await getPending(tabId);
          return !!p && Date.now() - p.at < PROMPT_TTL;
        }
        case "inline.open": {
          if (m.kind === "save" && frameId !== 0) return fail("err.expired");
          const all = await inlineSessions();
          // One menu per frame; opening a new one invalidates the previous token.
          for (const [k, v] of Object.entries(all)) if (v.tabId === tabId && v.frameId === frameId) delete all[k];
          const token = b64u(randomBytes(24));
          const fields = m.kind === "card" || m.kind === "identity" ? { fields: m.fields ?? [] } : {};
          all[token] = { tabId, frameId, origin: new URL(url).origin, kind: m.kind, email: m.email, createdAt: Date.now(), ...fields };
          await setMap("inline", all);
          return { token };
        }
        case "inline.closed": {
          const all = await getMap<InlineSession>("inline");
          if (all[m.token]?.tabId === tabId && all[m.token]?.frameId === frameId) await dropInline(m.token);
          return true;
        }
      }
    }

    chrome.runtime.onMessage.addListener((msg: unknown, sender, reply: (r: Reply) => void) => {
      const kind = classify(sender);
      let p: Promise<unknown>;
      if (kind === "popup" && isPopupRequest(msg)) p = handlePopup(msg);
      else if (kind === "inline" && isInlineRequest(msg)) p = handleInline(msg, sender);
      else if (kind === "content" && isContentRequest(msg)) p = handleContent(msg, sender);
      else if (kind === "offscreen")
        return; // the offscreen document only answers
      else {
        reply({ ok: false, error: "bad request" });
        return;
      }
      p.then(
        (data) => reply({ ok: true, data }),
        (e) => reply({ ok: false, error: replyError(e) }),
      );
      return true;
    });

    // A build made for one instance (lib/baked.ts) starts connected to it, as if the user had
    // typed it: the same "server" entry setServer writes. Only on a fresh install, so an update
    // never moves someone who chose another server with "Change server". Then it shows the
    // instance's "next steps" (pin the icon, paste a setup code) in an ordinary tab: the tab the
    // install started from when it is still open, else a new one. That page is the web vault's;
    // the extension loads nothing from it.
    chrome.runtime.onInstalled.addListener(
      (d) =>
        void (async () => {
          if (d.reason !== "install" || !BAKED_SERVER) return;
          const server = normalizeServer(BAKED_SERVER);
          if (!(await baseUrl())) await chrome.storage.local.set({ server });
          const url = `${server}/extension?installed=1`;
          const isPage = (u?: string) => !!u && URL.canParse(u) && new URL(u).origin === server && new URL(u).pathname === "/extension";
          const open = (await chrome.tabs.query({})).find((t) => isPage(t.url));
          if (open?.id) await chrome.tabs.update(open.id, { url, active: true });
          else await chrome.tabs.create({ url });
        })().catch(() => {}),
    );

    chrome.commands.onCommand.addListener(
      (cmd, tab) =>
        void (async () => {
          if (cmd !== "autofill" || !tab?.id || !tab.url) return;
          await ensureResumed();
          if (!session) return openPopup(tab.id);
          const match = live(session).filter((i) => i.payload.type === "login" && loginMatches(i.payload, tab.url!));
          const r = match.length === 1 ? await fillTab(match[0]!.id, tab.id, false).catch(() => null) : null;
          if (r !== true) await openPopup(tab.id);
        })(),
    );

    chrome.tabs.onRemoved.addListener(
      (tabId) =>
        void (async () => {
          await setPending(tabId, undefined);
          const submits = await getMap<number[]>("submits");
          if (submits[tabId]) {
            delete submits[tabId];
            await setMap("submits", submits);
          }
        })().catch(() => {}),
    );
    // A navigation ends every inline session of that frame.
    chrome.webNavigation.onCommitted.addListener(
      (d) =>
        void inlineSessions().then(async (all) => {
          let changed = false;
          for (const [k, v] of Object.entries(all))
            if (v.tabId === d.tabId && (v.frameId === d.frameId || d.frameId === 0)) {
              delete all[k];
              changed = true;
            }
          if (changed) await setMap("inline", all);
        }),
    );
  },
});

function deviceName(): string {
  const ua = navigator.userAgent;
  const b = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : "Chrome";
  const os = /Android/.test(ua)
    ? "Android"
    : /Mac OS X/.test(ua)
      ? "macOS"
      : /Windows/.test(ua)
        ? "Windows"
        : /Linux/.test(ua)
          ? "Linux"
          : "";
  return `${b}${os ? " on " + os : ""} (extension)`;
}
