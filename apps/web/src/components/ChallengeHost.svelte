<script lang="ts">
  // Shows the bot check whenever the SDK asks for one (Platform.challenge → solveChallenge).
  import { ChallengeCancelled, challenge } from "../lib/challenge.svelte.ts";
  import ChallengeDialog from "./ChallengeDialog.svelte";
</script>

{#if challenge.pending}
  {@const p = challenge.pending}
  {#key p}
    <ChallengeDialog
      origin={p.origin}
      action={p.action}
      onresult={(token) => p.resolve(token)}
      oncancel={() => p.reject(new ChallengeCancelled())}
    />
  {/key}
{/if}
