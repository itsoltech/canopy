<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { unifiedTextDiff } from "@canopy/domain/text-diff";
  import { originName } from "@canopy/ui/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Diff from "#lib/features/threads/components/Diff.svelte";
  import { languageOfPath } from "#lib/shared/ui/code/languages.ts";
  import CodeBlock from "#lib/shared/ui/CodeBlock.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let {
    run,
    trial,
    parent,
    class: className,
  }: {
    run: ResearchRun;
    trial: ResearchTrial;
    parent: ResearchTrial | undefined;
    class?: ClassValue;
  } = $props();

  // Each trial carries all replacement files. Missing entries use the commit,
  // whose source text isn't part of the detail response.
  function contents(item: ResearchTrial | undefined) {
    return new Map(item?.files?.map((file) => [file.path, file.content]));
  }

  const before = $derived(contents(parent));
  const after = $derived(contents(trial));
  const paths = $derived([...new Set([...after.keys(), ...before.keys()])]);
</script>

{#snippet source(path: string, content: string, label: string)}
  <div class="grid min-w-0 grid-cols-1 gap-1">
    <div class="flex items-center justify-between gap-2 text-sm/5">
      <h4 class="font-medium">{label}</h4>
      <CopyButton text={content} label="Copy {path}" />
    </div>
    {#if content}<CodeBlock {label} text={content} />{:else}<p class="text-muted">Empty file</p>{/if}
  </div>
{/snippet}

<section class={["grid min-w-0 grid-cols-1 gap-1", className]}>
  <h3 class="font-medium">File changes</h3>
  {#each paths as path (path)}
    {@const previous = before.get(path)}
    {@const current = after.get(path)}
    <Disclosure summaryClass="py-1 text-sm/5 wrap-anywhere">
      {#snippet summary()}
        {path}
        <span class="text-muted">
          · {current === undefined ? "From commit" : previous === current ? "Unchanged" : "Replacement"}</span
        >
      {/snippet}
      <div class="grid min-w-0 grid-cols-1 gap-2 py-2">
        {#if previous !== undefined && current !== undefined && previous !== current && parent}
          {@const patch = unifiedTextDiff(previous, current)}
          {@const comparison = originName(run, parent.index) + " → " + originName(run, trial.index)}
          {#if patch.kind === "text"}
            <p class="text-sm/5 text-muted">{comparison}</p>
            <Diff diff={patch.diff} label={comparison + " · " + path} lang={languageOfPath(path)} toolbar={false} />
          {:else}
            <p class="text-sm/5 text-muted">This diff is too large. Compare the full files.</p>
            {@render source(path, previous, originName(run, parent.index))}
          {/if}
        {:else if current === undefined && parent && previous !== undefined}
          <p class="text-sm/5 text-muted">{originName(run, trial.index)} uses the file from the commit.</p>
          {@render source(path, previous, originName(run, parent.index))}
        {:else if previous === undefined}
          <p class="text-sm/5 text-muted">Only the replacement file is available.</p>
        {/if}
        {#if current !== undefined}
          {@render source(path, current, originName(run, trial.index))}
        {/if}
      </div>
    </Disclosure>
  {/each}
</section>
