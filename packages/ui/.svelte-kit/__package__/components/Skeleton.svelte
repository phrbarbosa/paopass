<script lang="ts">
  import { uiText } from "../text.svelte.ts";
  let { lines = 3 }: { lines?: number } = $props();
</script>

<div class="sk" role="status" aria-label={uiText.loading}>
  {#each Array.from({ length: lines }, (_, i) => i) as i (i)}<span class="line" class:short={i === lines - 1}></span>{/each}
</div>

<style>
  .sk {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .line {
    height: 0.9rem;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--surface-2), var(--border), var(--surface-2));
    background-size: 200% 100%;
    animation: sh 1.4s ease-in-out infinite;
  }
  .short {
    width: 60%;
  }
  @keyframes sh {
    to {
      background-position: -200% 0;
    }
  }
</style>
