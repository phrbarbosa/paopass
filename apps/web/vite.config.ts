import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { brandPlugin } from "./vite/brand.ts";
import { buildInfoPlugin } from "./vite/build-info.ts";

export default defineConfig({
  plugins: [brandPlugin(), buildInfoPlugin(), svelte()],
  build: { target: "es2022", sourcemap: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  server: { proxy: { "/api": "http://localhost:8787" } },
});
