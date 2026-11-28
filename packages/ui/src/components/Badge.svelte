<script lang="ts">
  import type { Snippet } from "svelte";
  let { tone = "neutral", children }: { tone?: "neutral" | "accent" | "ok" | "warn" | "danger"; children: Snippet } = $props();
</script>

<span class="badge {tone}">{@render children()}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px var(--sp-2);
    border-radius: 999px;
    font-size: var(--fs-xs);
    font-weight: 600;
    background: var(--surface-2);
    color: var(--text);
    white-space: nowrap;
  }
  .accent {
    background: var(--accent-soft);
  }
  .ok {
    background: var(--ok-soft);
  }
  .warn {
    background: var(--warn-soft);
  }
  .danger {
    background: var(--danger-soft);
  }
</style>
