# Branding (white-label)

PaoPass is the engine; your instance can carry your own name, colors and icon. Branding is
applied **at build time**, so it can never loosen the Content-Security-Policy and nothing is
uploaded to the server at runtime.

1. Copy `branding/default/` to `branding/custom/` (gitignored), or point `PAOPASS_BRAND_DIR`
   at any folder with the same files.
2. Edit `brand.json` ([schema](brand.schema.json)) and replace `icon.svg` (square app icon,
   ideally with its own background) and `logo.svg` (the mark shown in the app header).
3. Build and deploy: `pnpm --filter @paopass/server run setup` (or `pnpm --filter @paopass/web build`
   followed by `pnpm --filter @paopass/server run deploy`).

The build fails if:

- `brand.json` is invalid (see the schema), or
- an SVG contains anything outside a strict allowlist (scripts, event handlers, external
  references, `foreignObject`, entities…), or
- `accent` can't produce an accessible theme (it always can; the generator adjusts lightness
  until WCAG 2.2 AA contrast holds).

What stays: the "Powered by PaoPass" line and the link to the source code in **Settings → About**.
PaoPass is AGPL-3.0: users of a modified instance are entitled to its source (`sourceUrl`).

Users can still pick any theme you allow in `themes`, and light, dark or system mode.
`branding/example/` is a complete sample brand used by the automated tests.
