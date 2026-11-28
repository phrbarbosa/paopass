import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["vite/**/*.test.ts"], environment: "node" } });
