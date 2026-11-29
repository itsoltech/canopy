<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";

  let {
    label,
    description,
    summary,
    control,
    class: className,
  }: {
    label: string;
    description?: string | undefined;
    summary: string;
    control: Snippet<[{ "aria-labelledby": string }]>;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
</script>

<div class={["flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4", className]}>
  <div class="min-w-0 flex-1">
    <p id="{id}-label" class="text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">{label}</p>
    {#if description}<p class="text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">{description}</p>{/if}
  </div>
  <div class="w-full shrink-0 sm:w-64">
    {@render control({ "aria-labelledby": `${id}-label ${id}-value` })}
    <span id="{id}-value" class="sr-only">{summary}</span>
  </div>
</div>
