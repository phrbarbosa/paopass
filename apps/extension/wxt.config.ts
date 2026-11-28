import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-svelte"],
  manifest: ({ browser }) => ({
    name: "PaoPass",
    description: "Zero-knowledge password manager for your self-hosted PaoPass server.",
    permissions: ["storage", "activeTab", "scripting", "alarms", "clipboardWrite", "webNavigation"],
    // Content scripts must run on every site to detect login forms and offer to save logins.
    host_permissions: ["<all_urls>"],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'",
    },
    commands: {
      autofill: { suggested_key: { default: "Ctrl+Shift+L", mac: "Command+Shift+L" }, description: "Fill the login for this page" },
    },
    icons: { 128: "icon.png" },
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: { id: "paopass@paopass.dev", strict_min_version: "140.0", data_collection_permissions: { required: ["none"] } },
          },
        }
      : {}),
  }),
});
