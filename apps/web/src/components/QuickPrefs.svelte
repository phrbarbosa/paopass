<script lang="ts">
  // Language and light/dark switch available before sign-in.
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import { LANGS, i18n, setLang, t } from "../lib/i18n.svelte.ts";
  import { setMode, theme } from "../lib/theme.svelte.ts";

  const nextMode = $derived(theme.mode === "system" ? "dark" : theme.mode === "dark" ? "light" : "system");
  const modeIcon = $derived(theme.mode === "dark" ? "moon" : theme.mode === "light" ? "sun" : "monitor");
  const modeLabel = $derived(
    t("Appearance: {mode}. Switch to {next}", {
      mode: t(theme.mode === "system" ? "System" : theme.mode === "dark" ? "Dark" : "Light"),
      next: t(nextMode === "system" ? "System" : nextMode === "dark" ? "Dark" : "Light"),
    }),
  );
</script>

<div class="qp">
  <label class="sr-only" for="qp-lang">{t("Language")}</label>
  <select id="qp-lang" value={i18n.lang} onchange={(e) => setLang(e.currentTarget.value as "en" | "pt")}>
    {#each LANGS as l (l.id)}<option value={l.id}>{l.label}</option>{/each}
  </select>
  <IconButton icon={modeIcon} label={modeLabel} onclick={() => setMode(nextMode)} />
</div>

<style>
  .qp {
    display: flex;
    align-items: center;
    gap: var(--sp-1);
  }
  select {
    border: 1px solid var(--border);
    background: var(--surface);
    border-radius: var(--radius-sm);
    padding: var(--sp-1) var(--sp-2);
    font-size: var(--fs-sm);
    min-height: 2.25rem;
  }
</style>
