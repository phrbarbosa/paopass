<script lang="ts">
  import Icon from "./Icon.svelte";
  let { size = 18, label }: { size?: number; label?: string } = $props();
</script>

<span class="spin" role={label ? "status" : undefined}><Icon name="spinner" {size} {label} /></span>

<style>
  .spin {
    display: inline-flex;
    animation: rot 0.9s linear infinite;
  }
  @keyframes rot {
    to {
      transform: rotate(360deg);
    }
  }
</style>
