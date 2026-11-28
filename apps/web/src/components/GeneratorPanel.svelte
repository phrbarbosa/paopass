<script lang="ts">
  import { generatePassphrase, generatePassword, passphraseEntropy, passwordEntropy } from "@paopass/core";
  import Button from "@paopass/ui/components/Button.svelte";
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import Segmented from "@paopass/ui/components/Segmented.svelte";
  import Strength from "@paopass/ui/components/Strength.svelte";
  import { copy } from "../lib/clipboard.ts";
  import { t } from "../lib/i18n.svelte.ts";
  import { getPref, setPref } from "../lib/storage.ts";

  let { onuse }: { onuse?: (pw: string) => void } = $props();
  const saved = (() => {
    try {
      return JSON.parse(getPref("generator") ?? "{}") as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  let kind = $state<"password" | "passphrase">(saved.kind === "passphrase" ? "passphrase" : "password");
  let length = $state(Number(saved.length ?? 20));
  let symbols = $state(saved.symbols !== false);
  let avoidAmbiguous = $state(saved.avoidAmbiguous === true);
  let words = $state(Number(saved.words ?? 5));
  let separator = $state(typeof saved.separator === "string" ? saved.separator : "-");
  let capitalize = $state(saved.capitalize !== false);
  let includeNumber = $state(saved.includeNumber !== false);
  let value = $state("");
  let n = $state(0);

  const bits = $derived(
    kind === "password"
      ? passwordEntropy({ length, symbols, avoidAmbiguous })
      : passphraseEntropy({ words, separator, capitalize, includeNumber }),
  );
  const score = $derived(bits < 50 ? 1 : bits < 70 ? 2 : bits < 100 ? 3 : 4);

  $effect(() => {
    void n;
    value =
      kind === "password"
        ? generatePassword({ length, symbols, avoidAmbiguous })
        : generatePassphrase({ words, separator, capitalize, includeNumber });
    setPref("generator", JSON.stringify({ kind, length, symbols, avoidAmbiguous, words, separator, capitalize, includeNumber }));
  });
</script>

<div class="gen stack">
  <Segmented
    label={t("Type")}
    bind:value={kind}
    options={[
      { value: "password", label: t("Password") },
      { value: "passphrase", label: t("Passphrase") },
    ]}
  />
  <output class="out mono" aria-live="polite" aria-label={t("Generated password")}>{value}</output>
  <Strength {score} {bits} />
  {#if kind === "password"}
    <label class="range">
      <span>{t("Length")} <strong>{length}</strong></span>
      <input type="range" min="8" max="64" bind:value={length} />
    </label>
    <div class="row">
      <Checkbox label={t("Symbols (!@#…)")} bind:checked={symbols} />
      <Checkbox label={t("Avoid look-alikes (l, 1, O, 0)")} bind:checked={avoidAmbiguous} />
    </div>
  {:else}
    <label class="range">
      <span>{t("Words")} <strong>{words}</strong></span>
      <input type="range" min="3" max="10" bind:value={words} />
    </label>
    <div class="row">
      <Checkbox label={t("Capitalize")} bind:checked={capitalize} />
      <Checkbox label={t("Add a number")} bind:checked={includeNumber} />
      <label class="sep">
        {t("Separator")}
        <select bind:value={separator}>
          <option value="-">-</option>
          <option value=".">.</option>
          <option value="_">_</option>
          <option value=" ">{t("space")}</option>
        </select>
      </label>
    </div>
  {/if}
  <div class="row">
    <Button icon="refresh" onclick={() => n++}>{t("Regenerate")}</Button>
    <Button icon="copy" onclick={() => copy(value, kind === "password" ? t("Password") : t("Passphrase"))}>{t("Copy")}</Button>
    {#if onuse}<Button variant="primary" icon="check" onclick={() => onuse(value)}>{t("Use this password")}</Button>{/if}
  </div>
</div>

<style>
  .out {
    display: block;
    font-size: var(--fs-lg);
    padding: var(--sp-4);
    border-radius: var(--radius);
    background: var(--surface-2);
    border: 1px solid var(--border);
    word-break: break-all;
    min-height: 3.5rem;
    user-select: all;
  }
  .range {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    font-size: var(--fs-sm);
  }
  .range input {
    width: 100%;
  }
  .sep {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
    font-size: var(--fs-sm);
  }
  .sep select {
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
    padding: 2px var(--sp-2);
  }
</style>
