<script lang="ts">
  import brand from "virtual:brand";
  import { buildPalette, PRESETS, brandTheme } from "@paopass/ui";
  import Section from "@paopass/ui/components/Section.svelte";
  import Segmented from "@paopass/ui/components/Segmented.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import { LANGS, i18n, setLang, t } from "../../lib/i18n.svelte.ts";
  import { setMode, setTheme, theme } from "../../lib/theme.svelte.ts";
  import { setStartScreen, startScreen, type StartScreen } from "../../lib/start.ts";

  let start = $state<StartScreen>(startScreen());

  // Swatch preview colors for each allowed theme (computed once, same generator as the CSS).
  const specs = brand.themes.map((x) =>
    x.id === "brand" && brand.accent ? brandTheme(brand.accent, x.label) : PRESETS.find((p) => p.id === x.id)!,
  );
  const swatches = specs.map((sp) => ({ id: sp.id, label: sp.label, light: buildPalette(sp, "light"), dark: buildPalette(sp, "dark") }));
</script>

<Section title={t("Theme")} icon="palette" description={t("Every theme meets WCAG 2.2 AA contrast in light and dark mode.")}>
  <div class="themes" role="radiogroup" aria-label={t("Theme")}>
    {#each swatches as sw (sw.id)}
      <button type="button" role="radio" aria-checked={theme.id === sw.id} class="theme" onclick={() => setTheme(sw.id)}>
        <span class="chips" aria-hidden="true">
          <span class="chip" style:background={sw.light.accent}></span>
          <span class="chip" style:background={sw.light.bg}></span>
          <span class="chip" style:background={sw.dark.accent}></span>
          <span class="chip" style:background={sw.dark.bg}></span>
        </span>
        <span>{i18n.lang === "pt" ? sw.label.pt : sw.label.en}</span>
      </button>
    {/each}
  </div>
</Section>

<Section title={t("Light or dark")} icon="sun">
  <Segmented
    label={t("Light or dark")}
    value={theme.mode}
    onchange={setMode}
    options={[
      { value: "system", label: t("System"), icon: "monitor" },
      { value: "light", label: t("Light"), icon: "sun" },
      { value: "dark", label: t("Dark"), icon: "moon" },
    ]}
  />
</Section>

<Section title={t("Open first")} icon="home" description={t("The screen you see after unlocking, on this device.")}>
  <Segmented
    label={t("Open first")}
    value={start}
    onchange={(v: string) => {
      start = v as StartScreen;
      setStartScreen(start);
    }}
    options={[
      { value: "items", label: t("Items"), icon: "vault" },
      { value: "authenticator", label: t("Authenticator"), icon: "clock" },
    ]}
  />
</Section>

<Section title={t("Language")} icon="language">
  <Select
    label={t("Language")}
    hideLabel
    value={i18n.lang}
    options={LANGS.map((l) => ({ value: l.id, label: l.label }))}
    onchange={(v) => setLang(v as "en" | "pt")}
  />
</Section>

<style>
  .themes {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
    gap: var(--sp-2);
  }
  .theme {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    align-items: flex-start;
    padding: var(--sp-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    cursor: pointer;
    font-weight: 560;
    font-size: var(--fs-sm);
  }
  .theme[aria-checked="true"] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .chips {
    display: flex;
  }
  .chip {
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    border: 2px solid var(--surface);
    margin-right: -0.35rem;
  }
</style>
