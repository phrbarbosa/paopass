<script lang="ts">
  /**
   * Compare a safety number with the person it belongs to (in person or on a call). Used when
   * sharing a vault (the owner checks the member) and when a member verifies a vault's owner.
   */
  import Checkbox from "@paopass/ui/components/Checkbox.svelte";
  import { t } from "../lib/i18n.svelte.ts";

  let {
    email,
    fingerprint,
    label,
    compared = $bindable(false),
    testid = "safety-number",
  }: { email: string; fingerprint: string; label: string; compared?: boolean; testid?: string } = $props();
  const pretty = (fp: string) => fp.replace(/(\d{5}) ?/g, "$1 ").trim();
</script>

<div class="verify">
  <p class="small"><strong>{t("Check it's really them.")}</strong> {t("share.compare", { email })}</p>
  <p class="secret-code" data-testid={testid}>{pretty(fingerprint)}</p>
  <Checkbox {label} bind:checked={compared} />
</div>

<style>
  .verify {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
</style>
