<script lang="ts">
  // New master password: strength meter + breach check (HIBP k-anonymity), NIST 800-63B style —
  // minimum length and a blocklist, no composition rules.
  import { generatePassphrase, pwnedCount, quickStrength } from "@paopass/core";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Strength from "@paopass/ui/components/Strength.svelte";
  import { t } from "../lib/i18n.svelte.ts";

  let {
    value = $bindable(""),
    label,
    breached = $bindable<number | null>(null),
  }: { value?: string; label: string; breached?: number | null } = $props();
  let revealed = $state(false);
  const score = $derived(value ? quickStrength(value) : 0);
  let checking = $state(false);
  let lastChecked = "";

  export async function checkBreach(): Promise<number> {
    if (!value || value === lastChecked) return breached ?? 0;
    checking = true;
    try {
      breached = await pwnedCount(value);
      lastChecked = value;
    } catch {
      breached = null; // offline: don't block, the strength rule still applies
    } finally {
      checking = false;
    }
    return breached ?? 0;
  }

  function suggest() {
    value = generatePassphrase({ words: 5, separator: "-", capitalize: true, includeNumber: true });
    revealed = true;
    breached = 0;
    lastChecked = value;
  }
  $effect(() => {
    if (value !== lastChecked) breached = null;
  });
  const hint = $derived(
    breached
      ? undefined
      : value.length && value.length < 12
        ? t("Use at least 12 characters ({n} so far).", { n: value.length })
        : t("A sentence of 4–5 unrelated words is strong and easy to remember."),
  );
</script>

<div class="stack-sm">
  <SecretField
    {label}
    bind:value
    bind:revealed
    autocomplete="new-password"
    required
    minlength={12}
    {hint}
    error={breached ? t("This password appeared in {n} data breaches. Choose another one.", { n: breached.toLocaleString() }) : undefined}
    ongenerate={suggest}
    onblur={() => value.length >= 12 && void checkBreach()}
  />
  {#if value}
    <Strength {score} label={checking ? t("Checking known breaches…") : undefined} />
  {/if}
</div>
