<script lang="ts">
  import type { SetupValue } from "./planning.ts";
  import type { ClassValue } from "svelte/elements";
  import CodeBlock from "#lib/shared/ui/CodeBlock.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";

  let {
    items,
    code = false,
    class: className,
  }: {
    items: readonly SetupValue[];
    code?: boolean;
    class?: ClassValue;
  } = $props();
</script>

<dl class={["@container grid min-w-0 grid-cols-1 gap-1 wrap-anywhere tabular-nums select-text", className]}>
  {#each items as item, i (i)}
    {#if item.original || item.markdown || item.value.includes("\n")}
      <div class="grid min-w-0 grid-cols-1 gap-1 py-1 first:pt-0 last:pb-0">
        <dt class="flex items-center justify-between gap-2 font-medium">
          {item.name}
          <CopyButton
            text={item.original ?? item.markdown ?? item.value}
            label={item.original ? "Copy instructions with item target" : "Copy " + item.name}
          />
        </dt>
        <dd class="min-w-0">
          {#if item.markdown}
            <Markdown text={item.markdown} breaks />
          {:else if code}
            <CodeBlock label={item.name} text={item.value} />
          {:else}
            <p class="text-base/6 whitespace-pre-wrap sm:text-sm/6">{item.value}</p>
          {/if}
        </dd>
      </div>
    {:else}
      <div class="grid min-w-0 grid-cols-1 gap-x-3 @sm:grid-cols-[min(30%,12rem)_minmax(0,1fr)]">
        <dt class="font-medium">{item.name}</dt>
        <dd class="min-w-0 whitespace-pre-wrap text-muted">{item.value}</dd>
      </div>
    {/if}
  {/each}
</dl>
