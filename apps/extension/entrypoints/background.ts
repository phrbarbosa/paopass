/**
 * Background service worker: the only context that holds keys. The popup and content
 * scripts talk to it through messages; content scripts never receive secrets except a
 * fill payload for a frame whose origin matches the item, triggered by a user action.
 *
 * MV3 may suspend this worker at any time. While unlocked, the raw Account Key is kept in
 * chrome.storage.session (memory-only, cleared when the browser closes, not readable by
 * content scripts) so the session can be resumed after a suspension.
 */
import {
  ApiError,
  LockedDevice,
  b64u,
  fromB64u,
  login,
  loginMatches,
  parseTotp,
  registrableDomain,
  totp,
  type ItemPayload,
  type LoginItem,
  type Session,
} from "@paopass/core";
import type { ContentCommand, ContentRequest, ItemSummary, PendingSave, PopupRequest, Reply, Status } from "../lib/messages.ts";
import { makePlatform, normalizeServer } from "../lib/platform.ts";

const AUTOLOCK_MIN = 15;

export default defineBackground({
  type: "module",
  main() {
    let session: Session | null = null;
    let resuming: Promise<void> | null = null;
    const pending = new Map<number, PendingSave>();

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
        session.sync().catch(() => {});
      })().finally(() => (resuming = null));
      await resuming;
    }

    async function onUnlocked(s: Session, akRaw: Uint8Array) {
      session = s;
      await chrome.storage.session.set({ ak: b64u(akRaw) });
      akRaw.fill(0);
      touch();
    }

    async function lock() {
      session?.lock();
      session = null;
      await chrome.storage.session.remove("ak");
      pending.clear();
      await chrome.alarms.clear("autolock");
    }

    function touch() {
      void chrome.alarms.create("autolock", { delayInMinutes: AUTOLOCK_MIN });
    }
    chrome.alarms.onAlarm.addListener((a) => {
      if (a.name === "autolock") void lock();
    });

    async function status(): Promise<Status> {
      const url = await baseUrl();
      if (!url) return { state: "setup" };
      await ensureResumed();
      if (session) {
        session.sync().catch(() => {}); // popup opened: refresh in the background
        return { state: "unlocked", baseUrl: url, email: session.email };
      }
      const locked = await LockedDevice.restore(await platform());
      return locked ? { state: "locked", baseUrl: url, email: locked.email } : { state: "login", baseUrl: url };
    }

    function need(): Session {
      if (!session) throw new Error("locked");
      touch();
      return session;
    }

    function personalVault(s: Session): string {
      const id = s.personalVaultId;
      if (!id) throw new Error("Your personal vault failed verification. Open the web vault and check Settings → Activity.");
      return id;
    }

    function summary(id: string, p: ItemPayload, tabUrl?: string): ItemSummary {
      const sub =
        p.type === "login"
          ? (p.username ?? p.email ?? "")
          : p.type === "card"
            ? p.number
              ? `•••• ${p.number.slice(-4)}`
              : ""
            : p.type === "alias"
              ? p.address
              : "";
      return {
        id,
        type: p.type,
        title: p.title,
        subtitle: sub,
        favorite: !!p.favorite,
        matches: !!tabUrl && p.type === "login" && loginMatches(p, tabUrl),
        hasTotp: p.type === "login" && !!p.totp,
      };
    }

    async function fill(id: string, tabId: number) {
      const s = need();
      const it = s.item(id);
      if (!it || it.payload.type !== "login") throw new Error("not a login");
      const p = it.payload;
      const frames = (await chrome.webNavigation?.getAllFrames?.({ tabId }).catch(() => null)) ?? null;
      const tab = await chrome.tabs.get(tabId);
      // Fill every frame whose URL matches the item (top frame first). Never a non-matching frame.
      const targets = (frames ?? [{ frameId: 0, url: tab.url ?? "" }]).filter((f) => f.url && loginMatches(p, f.url));
      if (!targets.length) throw new Error("This login is not saved for this site");
      const code = p.totp ? (await totp(parseTotp(p.totp))).code : undefined;
      for (const f of targets) {
        const cmd: ContentCommand = {
          t: "fill",
          expectedOrigin: new URL(f.url).origin,
          username: p.username ?? p.email,
          password: p.password,
          totp: code,
        };
        await chrome.tabs.sendMessage(tabId, cmd, { frameId: f.frameId }).catch(() => {});
      }
    }

    async function handlePopup(m: PopupRequest): Promise<unknown> {
      switch (m.t) {
        case "status":
          return status();
        case "setServer": {
          const url = normalizeServer(m.url);
          const res = await fetch(`${url}/api/v1/health`).catch(() => null);
          if (!res?.ok) throw new Error("No PaoPass server answered at that address");
          await chrome.storage.local.set({ server: url });
          return status();
        }
        case "login": {
          let used = false;
          const { session: s } = await login(await platform(), {
            email: m.email,
            password: m.password,
            secretKey: m.secretKey,
            deviceName: deviceName(),
            // One shot: the popup asks again (with a fresh code) if this one is rejected.
            twoFactorCode: async () => {
              if (!m.code || used) throw new Error(m.code ? "invalid two-factor code" : "two-factor code required");
              used = true;
              return m.code;
            },
          });
          // Re-derive the AK for resumable storage via local unlock (same password).
          const locked = (await LockedDevice.restore(await platform()))!;
          s.lock();
          const { session: s2, akRaw } = await locked.unlockKeepingKey(m.password);
          await onUnlocked(s2, akRaw);
          return status();
        }
        case "unlock": {
          const locked = await LockedDevice.restore(await platform());
          if (!locked) throw new Error("not logged in");
          const { session: s, akRaw } = await locked.unlockKeepingKey(m.password);
          await onUnlocked(s, akRaw);
          s.sync().catch(() => {});
          return status();
        }
        case "lock":
          await lock();
          return status();
        case "logout": {
          await ensureResumed();
          if (session) await session.logout();
          else await (await LockedDevice.restore(await platform()))?.forget();
          session = null;
          await chrome.storage.session.remove("ak");
          return status();
        }
        case "list": {
          const s = need();
          const items = m.q ? s.search(m.q) : s.items().filter((i) => !i.trashed);
          return items
            .map((i) => summary(i.id, i.payload, m.tabUrl))
            .sort(
              (a, b) => Number(b.matches) - Number(a.matches) || Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title),
            );
        }
        case "item":
          return need().item(m.id)?.payload ?? null;
        case "totp": {
          const p = need().item(m.id)?.payload;
          if (p?.type !== "login" || !p.totp) throw new Error("no TOTP");
          return totp(parseTotp(p.totp));
        }
        case "fill":
          await fill(m.id, m.tabId);
          return true;
        case "pendingSave":
          return pending.get(m.tabId) ?? null;
        case "dismissPending":
          pending.delete(m.tabId);
          await chrome.action.setBadgeText({ tabId: m.tabId, text: "" });
          return true;
        case "savePending": {
          const s = need();
          const ps = pending.get(m.tabId);
          if (!ps) throw new Error("nothing to save");
          if (ps.existingId) {
            const cur = s.item(ps.existingId)!.payload as LoginItem;
            await s.updateItem(ps.existingId, { ...cur, password: ps.password, passwordUpdatedAt: Date.now() });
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
          pending.delete(m.tabId);
          await chrome.action.setBadgeText({ tabId: m.tabId, text: "" });
          return true;
        }
        case "createAlias": {
          const s = need();
          let prefix: string | undefined;
          try {
            prefix = m.tabUrl
              ? (registrableDomain(m.tabUrl) ?? "")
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
            note: m.tabUrl ? `Created on ${new URL(m.tabUrl).hostname}` : undefined,
          });
          return r.address;
        }
        case "createLogin": {
          const s = need();
          return s.createItem(personalVault(s), m.payload);
        }
      }
    }

    async function handleContent(m: ContentRequest, sender: chrome.runtime.MessageSender) {
      if (m.t !== "submitted" || !sender.tab?.id || !sender.url) return;
      // Trust the browser-provided frame URL, not the message.
      const url = sender.url;
      if (!/^https?:/.test(url) || !m.password || m.password.length > 512) return;
      await ensureResumed();
      if (!session) return; // locked: we cannot compare, so don't prompt
      const logins = session.items().filter((i) => !i.trashed && i.payload.type === "login" && loginMatches(i.payload, url));
      const same = logins.find((i) => {
        const p = i.payload as LoginItem;
        return (p.username ?? p.email ?? "") === m.username || (!m.username && logins.length === 1);
      });
      if (same && (same.payload as LoginItem).password === m.password) return; // nothing new
      pending.set(sender.tab.id, { url, username: m.username.slice(0, 256), password: m.password, existingId: same?.id });
      await chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: "#b46f12" });
      await chrome.action.setBadgeText({ tabId: sender.tab.id, text: "+" });
    }

    chrome.runtime.onMessage.addListener((msg, sender, reply: (r: Reply) => void) => {
      // Extension pages (popup, or the popup opened in a tab) have our own origin; content
      // scripts report the web page's URL. Only extension pages may use the privileged API.
      const fromExtensionPage = sender.id === chrome.runtime.id && !!sender.url?.startsWith(chrome.runtime.getURL(""));
      const p = fromExtensionPage ? handlePopup(msg as PopupRequest) : handleContent(msg as ContentRequest, sender);
      p.then(
        (data) => reply({ ok: true, data }),
        (e) => reply({ ok: false, error: e instanceof ApiError ? e.message : String((e as Error)?.message ?? e) }),
      );
      return true;
    });

    chrome.commands.onCommand.addListener(
      (cmd, tab) =>
        void (async () => {
          if (cmd !== "autofill" || !tab?.id || !tab.url) return;
          await ensureResumed();
          if (!session) {
            await chrome.action.openPopup?.().catch(() => {});
            return;
          }
          const match = session.items().filter((i) => !i.trashed && i.payload.type === "login" && loginMatches(i.payload, tab.url!));
          if (match.length === 1) await fill(match[0]!.id, tab.id).catch(() => {});
          else await chrome.action.openPopup?.().catch(() => {});
        })(),
    );

    chrome.tabs.onRemoved.addListener((id) => pending.delete(id));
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
