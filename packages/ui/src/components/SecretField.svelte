<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import { uiText } from "../text.svelte.ts";
  import IconButton from "./IconButton.svelte";
  import TextField from "./TextField.svelte";

  let {
    label,
    value = $bindable(),
    revealed = $bindable(false),
    oncopy,
    ongenerate,
    ...rest
  }: HTMLInputAttributes & {
    label: string;
    value?: string | undefined;
    revealed?: boolean;
    hint?: string;
    error?: string;
    oncopy?: (v: string) => void;
    ongenerate?: () => void;
  } = $props();
</script>

<TextField {label} bind:value type={revealed ? "text" : "password"} mono={revealed} spellcheck={false} autocapitalize="off" {...rest}>
  {#snippet end()}
    <IconButton
      size="sm"
      icon={revealed ? "eye-off" : "eye"}
      label="{revealed ? uiText.hide : uiText.show} {label}"
      pressed={revealed}
      onclick={() => (revealed = !revealed)}
    />
    {#if ongenerate}<IconButton size="sm" icon="wand" label="{uiText.generate} {label}" onclick={ongenerate} />{/if}
    {#if oncopy}<IconButton
        size="sm"
        icon="copy"
        label="{uiText.copy} {label}"
        disabled={!value}
        onclick={() => oncopy(value ?? "")}
      />{/if}
  {/snippet}
</TextField>
