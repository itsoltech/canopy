<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { promptTints } from "@canopy/client-state/playful";
  import type { PromptRange } from "@canopy/domain/playful-prompts";
  import { palette } from "@canopy/ui";

  let { text, shortcut, class: className }: { text: string; shortcut: PromptRange; class?: ClassValue } = $props();
</script>

{#each promptTints(shortcut, text) as { from, to, tint } (from)}<span
    class={["underline decoration-dotted underline-offset-2", className]}
    style:color={`light-dark(${palette[tint][700]}, ${palette[tint][300]})`}>{text.slice(from, to)}</span
  >{/each}
