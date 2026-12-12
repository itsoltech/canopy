<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { validExactThreadFilePath } from "@canopy/domain/thread-files";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MiddleTruncatedText from "#lib/shared/ui/MiddleTruncatedText.svelte";
  import { useWorkspace } from "#lib/features/workspace/workspace.svelte.ts";

  let {
    paths,
    onopen,
    class: className,
  }: {
    paths: string[];
    onopen: () => void;
    class?: ClassValue;
  } = $props();

  const workspace = useWorkspace();
  const id = $props.id();
  let expanded = $state(false);
  const limit = 3;

  function open(path: string) {
    const view = workspace?.();

    if (!view) return;
    onopen();
    view.open({ threadId: view.threadId, path: `./${path}` });
  }
</script>

{#snippet files(items: string[])}
  <ul role="list" class="grid min-w-0 grid-cols-1">
    {#each items as path (path)}
      <li class="min-w-0 font-mono text-sm/5 sm:text-xs/5">
        {#if workspace && validExactThreadFilePath(`./${path}`)}
          <button
            type="button"
            class="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-zinc-700 focus-ring hover:bg-hover sm:min-h-7 dark:text-zinc-300 pointer-coarse:min-h-12"
            aria-label={`Open ${path}`}
            onclick={() => open(path)}
          >
            <Icon name="document-text" size="sm" />
            <MiddleTruncatedText text={path} class="min-w-0" />
          </button>
        {:else}
          <div class="px-2 py-1 break-all text-zinc-600 dark:text-zinc-400">{JSON.stringify(path)}</div>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class={["grid min-w-0 grid-cols-1", className]}>
  {@render files(paths.slice(0, limit))}
  {#if paths.length > limit}
    <div {id} class="t-acc-panel motion-reduce:transition-none" data-open={expanded || undefined} inert={!expanded}>
      <div class="motion-reduce:transition-none">{@render files(paths.slice(limit))}</div>
    </div>
    <button
      type="button"
      class="flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm/5 text-zinc-600 focus-ring hover:bg-hover sm:min-h-8 sm:text-xs/5 dark:text-zinc-400 pointer-coarse:min-h-12"
      aria-expanded={expanded}
      aria-controls={id}
      onclick={() => (expanded = !expanded)}
    >
      <Icon
        name="chevron-down"
        size="sm"
        class={["t-acc-chevron motion-reduce:transition-none", expanded && "rotate-180"]}
      />
      {expanded ? "Show fewer files" : "Show more files"}
    </button>
  {/if}
</div>
