import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { brandPlugin } from "./vite/brand.ts";
import { buildInfoPlugin } from "./vite/build-info.ts";
import { challengePlugin } from "./vite/challenge.ts";
import { extPlugin } from "./vite/ext.ts";

export default defineConfig({
  plugins: [brandPlugin(), challengePlugin(), extPlugin(), buildInfoPlugin(), svelte()],
  build: { target: "es2022", sourcemap: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  server: { proxy: { "/api": "http://localhost:8787" } },
});
