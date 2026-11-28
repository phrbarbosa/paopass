<script lang="ts">
  import { generatePassphrase, generatePassword, passphraseEntropy, passwordEntropy } from "@paopass/core";
  import CopyField from "./CopyField.svelte";
  import { t } from "../lib/i18n.ts";

  let { onuse }: { onuse?: (pw: string) => void } = $props();

  let mode = $state<"password" | "passphrase">("password");
  let length = $state(20);
  let lower = $state(true);
  let upper = $state(true);
  let digits = $state(true);
  let symbols = $state(true);
  let avoidAmbiguous = $state(false);
  let words = $state(5);
  let separator = $state("-");
  let capitalize = $state(true);
  let includeNumber = $state(true);
  let nonce = $state(0);

  const value = $derived.by(() => {
    void nonce;
    try {
      return mode === "password"
        ? generatePassword({ length, lower, upper, digits, symbols, avoidAmbiguous })
        : generatePassphrase({ words, separator, capitalize, includeNumber });
    } catch {
      return "";
    }
  });
  const bits = $derived(
    Math.round(
      mode === "password" ? passwordEntropy({ length, lower, upper, digits, symbols }) : passphraseEntropy({ words, includeNumber }),
    ),
  );
</script>

<div class="stack">
  <div class="tabs">
    <button class:active={mode === "password"} onclick={() => (mode = "password")}>{t("Random password")}</button>
    <button class:active={mode === "passphrase"} onclick={() => (mode = "passphrase")}>{t("Passphrase")}</button>
  </div>
  <div class="secret-key" style="text-align:left">{value}</div>
  <div class="row wrap">
    <CopyField {value} mono />
    <span class="spacer"></span>
    <span class="badge" class:warn={bits < 70}>{bits} {t("bits of entropy")}</span>
    <button onclick={() => nonce++}>{t("Generate")}</button>
    {#if onuse}<button class="primary" onclick={() => onuse(value)}>{t("Use this password")}</button>{/if}
  </div>
  {#if mode === "password"}
    <label class="field"><span>{t("Length")}: {length}</span><input type="range" min="8" max="64" bind:value={length} /></label>
    <div class="row wrap">
      <label class="check"><input type="checkbox" bind:checked={lower} /> {t("Lowercase")}</label>
      <label class="check"><input type="checkbox" bind:checked={upper} /> {t("Uppercase")}</label>
      <label class="check"><input type="checkbox" bind:checked={digits} /> {t("Digits")}</label>
      <label class="check"><input type="checkbox" bind:checked={symbols} /> {t("Symbols")}</label>
      <label class="check"><input type="checkbox" bind:checked={avoidAmbiguous} /> {t("Avoid ambiguous characters")}</label>
    </div>
  {:else}
    <label class="field"><span>{t("Words")}: {words}</span><input type="range" min="3" max="12" bind:value={words} /></label>
    <div class="row wrap">
      <label class="field" style="width:6rem"><span>{t("Separator")}</span><input maxlength="3" bind:value={separator} /></label>
      <label class="check"><input type="checkbox" bind:checked={capitalize} /> {t("Capitalize")}</label>
      <label class="check"><input type="checkbox" bind:checked={includeNumber} /> {t("Include a number")}</label>
    </div>
  {/if}
</div>
