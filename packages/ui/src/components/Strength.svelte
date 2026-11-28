<script lang="ts">
  import { uiText } from "../text.svelte.ts";
  /** score 0..4 (zxcvbn-style), bits = estimated entropy. */
  let { score, bits, label }: { score: number; bits?: number; label?: string } = $props();
  const tone = $derived(score <= 1 ? "danger" : score === 2 ? "warn" : "ok");
</script>

<div class="strength {tone}">
  <div class="bars" role="meter" aria-valuemin={0} aria-valuemax={4} aria-valuenow={score} aria-label={label ?? uiText.strength[score]}>
    {#each [0, 1, 2, 3] as i (i)}<span class:on={i < Math.max(1, score)}></span>{/each}
  </div>
  <span class="txt">
    {label ?? uiText.strength[score]}{#if bits !== undefined}<span class="muted"> · {Math.round(bits)} {uiText.bits}</span>{/if}
  </span>
</div>

<style>
  .strength {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    font-size: var(--fs-xs);
  }
  .bars {
    display: flex;
    gap: 3px;
    flex: none;
  }
  .bars span {
    width: 1.5rem;
    height: 5px;
    border-radius: 3px;
    background: var(--border);
  }
  .danger .on {
    background: var(--danger);
  }
  .warn .on {
    background: var(--warn);
  }
  .ok .on {
    background: var(--ok);
  }
  .txt {
    font-weight: 600;
  }
  .danger .txt {
    color: var(--danger);
  }
  .warn .txt {
    color: var(--warn);
  }
  .ok .txt {
    color: var(--ok);
  }
  .muted {
    color: var(--muted);
    font-weight: 400;
  }
</style>
