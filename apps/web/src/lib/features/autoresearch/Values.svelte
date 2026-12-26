<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import CodeBlock from "#lib/shared/ui/CodeBlock.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";

  let {
    items,
    class: className,
  }: {
    items: readonly { name: string; value: string }[];
    class?: ClassValue;
  } = $props();
</script>

<dl class={["grid min-w-0 grid-cols-1 gap-1 wrap-anywhere tabular-nums select-text", className]}>
  {#each items as item, i (i)}
    {#if item.value.includes("\n")}
      <div class="grid min-w-0 grid-cols-1 gap-1">
        <dt class="flex items-center justify-between gap-2 font-medium">
          {item.name}
          <CopyButton text={item.value} label="Copy {item.name}" />
        </dt>
        <dd><CodeBlock label={item.name} text={item.value} /></dd>
      </div>
    {:else}
      <div class="grid min-w-0 grid-cols-1 gap-x-3 @xs:grid-cols-[minmax(6rem,30%)_1fr]">
        <dt class="font-medium">{item.name}</dt>
        <dd class="min-w-0 whitespace-pre-wrap text-muted">{item.value}</dd>
      </div>
    {/if}
  {/each}
</dl>
