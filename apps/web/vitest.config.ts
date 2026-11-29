import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["vite/**/*.test.ts", "src/**/*.test.ts"], environment: "node" } });
