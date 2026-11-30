import { defineConfig } from "wxt";
import { bakedServer, geckoUpdateUrl } from "./scripts/lib/build-env.mjs";

// Test builds (extension e2e) shorten the clipboard timer at compile time and go to their own
// output directory, so a shipped build can never contain the shortened value.
const e2e = !!process.env.WXT_CLIP_CLEAR_MS;

// Firefox add-on ID. AMO requires it to be unique across all developers: paopass@paopass.dev is
// reserved for an official listing, and `run sign:firefox` builds with each operator's own ID
// (PAOPASS_GECKO_ID, generated once into apps/extension/.gecko-id by scripts/sign-firefox.mjs).
const geckoId = process.env.PAOPASS_GECKO_ID?.trim() || "paopass@paopass.dev";
if (!/^(\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}|[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+)$/i.test(geckoId))
  throw new Error(`PAOPASS_GECKO_ID "${geckoId}" is not a Firefox add-on ID ({GUID} or name@domain)`);

// Version override for a signed private Firefox build (`run sign:firefox`: package version plus a
// local build number, scripts/lib/sign-version.mjs), so the tracked package.json never changes.
const version = process.env.PAOPASS_EXT_VERSION?.trim();
if (version !== undefined && !/^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){0,3}$/.test(version))
  throw new Error(`PAOPASS_EXT_VERSION "${version}" is not an extension version (up to four numbers, e.g. 0.2.0.3)`);

// An instance's own build (`pnpm run provision-extension`, scripts/lib/build-env.mjs): the server
// the popup connects to without asking, and where Firefox looks for updates. Both stay unset in
// the generic build.
const server = bakedServer(process.env.PAOPASS_SERVER);
const updateUrl = geckoUpdateUrl(process.env.PAOPASS_GECKO_UPDATE_URL);

export default defineConfig({
  modules: ["@wxt-dev/module-svelte"],
  outDir: e2e ? (server ? ".output/e2e-baked" : ".output/e2e") : ".output",
  // Read by lib/baked.ts; "" in the generic build.
  vite: () => ({ define: { "import.meta.env.PAOPASS_SERVER": JSON.stringify(server ?? "") } }),
  manifest: ({ browser, command }) => ({
    name: "__MSG_extName__",
    description: "__MSG_extDescription__",
    ...(version ? { version } : {}),
    default_locale: "en",
    // Every permission is explained for store review in PERMISSIONS.md.
    permissions: [
      // storage: server address, settings, encrypted device state (local); the unlocked
      // Account Key and pending saves (session: memory-only, TRUSTED_CONTEXTS).
      "storage",
      // alarms: auto-lock timer and the 30 s clipboard clear, which must survive the MV3
      // service worker being suspended.
      "alarms",
      // clipboardWrite: copy a password/code from the background (offscreen document or
      // Firefox background page) so it can be cleared after the popup closes.
      "clipboardWrite",
      // webNavigation: list a tab's frames and their URLs (browser-provided, not page-provided)
      // to fill only frames whose origin and top-level site match the item.
      "webNavigation",
      // idle: lock when the system locks the screen or after the inactivity period.
      "idle",
      // offscreen (Chrome only): a hidden document with a DOM for clipboard access, since the
      // service worker has none. Firefox uses its background page instead.
      ...(browser === "firefox" ? [] : ["offscreen"]),
    ],
    // clipboardRead is optional and only requested when the user enables "only clear the
    // clipboard if it still holds what PaoPass copied" in Settings.
    optional_permissions: ["clipboardRead"],
    // Content scripts must run on every site to detect login forms, show the inline menu and
    // offer to save logins; the background needs it to read frame URLs for the fill policy.
    host_permissions: ["<all_urls>"],
    content_security_policy: {
      // frame-src: the popup frames the instance's bot-check page (Cloudflare Turnstile on its
      // own origin, apps/challenge). That origin is only known at runtime (GET /api/v1/instance
      // of the server the user connects to), and a manifest CSP is static, so it allows https
      // frames in general; before this directive extension pages could frame anything. The
      // background only accepts a challenge origin on the server's own registrable domain
      // (lib/challenge.ts). Test and dev builds also allow a local challenge Worker.
      extension_pages:
        "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; frame-src https:" +
        (e2e || command === "serve" ? " http://localhost:*" : ""),
    },
    // The inline menu is an extension page framed by the content script. On Chrome its URL
    // uses a per-session dynamic id, so pages cannot guess and frame it themselves.
    web_accessible_resources: [
      browser === "firefox"
        ? { resources: ["inline.html"], matches: ["http://*/*", "https://*/*"] }
        : { resources: ["inline.html"], matches: ["http://*/*", "https://*/*"], use_dynamic_url: true },
    ],
    commands: {
      autofill: { suggested_key: { default: "Ctrl+Shift+L", mac: "Command+Shift+L" }, description: "__MSG_cmdAutofill__" },
    },
    icons: { 128: "icon.png" },
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: geckoId,
              strict_min_version: "140.0",
              data_collection_permissions: { required: ["none"] },
              ...(updateUrl ? { update_url: updateUrl } : {}),
            },
          },
        }
      : {}),
  }),
});
