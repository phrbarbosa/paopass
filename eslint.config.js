// ESLint flat config: correctness + security rules for the whole monorepo.
// Security plugins: eslint-plugin-security (Node/JS sinks), eslint-plugin-no-unsanitized (Mozilla,
// DOM XSS sinks), plus project invariants that Semgrep also enforces (security/semgrep/).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import security from "eslint-plugin-security";
import noUnsanitized from "eslint-plugin-no-unsanitized";
import svelte from "eslint-plugin-svelte";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.output/**",
      "**/.wxt/**",
      "**/.wrangler/**",
      "**/src/vendor/**",
      "**/worker-configuration.d.ts",
      "**/test-results/**",
      "**/playwright-report/**",
      "reports/**",
      ".claude/**",
      "coverage/**",
      "**/coverage/**",
      ".stryker-tmp/**",
      "**/.svelte-check/**",
      "security/semgrep/**",
      "**/.svelte-kit/**",
      "packages/ui/types/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  ...svelte.configs["flat/recommended"],
  security.configs.recommended,
  noUnsanitized.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node, ...globals.serviceworker },
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            "*.js",
            "*.mjs",
            "scripts/*.mjs",
            "scripts/ci/*.mjs",
            "apps/*/scripts/*.mjs",
            "apps/*/scripts/lib/*.mjs",
            "apps/web/public/*.js",
            "apps/server/vitest.config.ts",
            "apps/challenge/vitest.config.ts",
            "apps/web/vite.config.ts",
            "apps/web/playwright.config.ts",
            "apps/web/playwright.ext.config.ts",
            "packages/core/vitest.config.ts",
            "packages/ui/vitest.config.ts",
            "apps/web/vitest.config.ts",
          ],
        },
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: [".svelte"],
      },
    },
    rules: {
      // Correctness
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/only-throw-error": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-implied-eval": "off",
      "@typescript-eslint/no-implied-eval": "error",
      "no-new-func": "error",
      "no-eval": "error",
      "no-script-url": "error",
      // Security invariants (see docs/security/sdlc.md)
      "svelte/no-at-html-tags": "error",
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "Use crypto.getRandomValues (core/crypto/bytes.ts)." },
        { object: "document", property: "write", message: "DOM XSS sink." },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='postMessage'] > Literal[value='*']",
          message: "postMessage needs an explicit target origin.",
        },
      ],
      // eslint-plugin-security: object-injection is noisy on typed code (index access is checked by TS).
      "security/detect-object-injection": "off",
      // Pragmatic relaxations for typed-but-dynamic JSON code paths.
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      // Shared code is compiled against both DOM and Workers lib types; an assertion that is
      // redundant under one is required under the other.
      "@typescript-eslint/no-unnecessary-type-assertion": "off",
      // Interface implementations (KV stores, DO handlers) are async by contract.
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true, allowBoolean: true }],
    },
  },
  {
    // Rune modules hold explicit $state; plain Map/URL/Date values inside them are snapshots by design.
    files: ["**/*.svelte.ts"],
    rules: { "svelte/prefer-svelte-reactivity": "off" },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  {
    files: ["packages/core/test/**/*.ts", "packages/core/scripts/**/*.ts"],
    languageOptions: { parserOptions: { projectService: false, project: ["packages/core/tsconfig.test.json"] } },
  },
  {
    files: ["apps/extension/**"],
    languageOptions: { globals: { ...globals.webextensions } },
  },
  {
    files: ["apps/server/src/**/*.ts"],
    rules: { "no-console": ["error", { allow: ["error", "warn"] }] },
  },
  {
    files: ["**/*.mjs", "**/*.js", "scripts/**"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Build/ops scripts read and write paths they compute themselves (never from network input).
    files: ["scripts/**", "apps/*/scripts/**", "packages/*/scripts/**", "apps/web/vite/**", "**/*.config.ts", "**/*.config.js"],
    rules: {
      "security/detect-non-literal-fs-filename": "off",
      "security/detect-child-process": "off",
      "security/detect-unsafe-regex": "off",
      "security/detect-non-literal-regexp": "off",
    },
  },
  {
    files: ["**/test/**", "**/*.test.ts", "**/e2e*/**"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
      "security/detect-non-literal-fs-filename": "off",
      "security/detect-unsafe-regex": "off",
      "@typescript-eslint/no-explicit-any": "off",
      // Tests assert that script URLs are rejected.
      "no-script-url": "off",
    },
  },
);
