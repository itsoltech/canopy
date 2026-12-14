<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { swap } from "#lib/shared/ui/motion.ts";
  import { previewWorkspace } from "./pools.ts";
  import PoolError from "./PoolError.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";

  let {
    sourceId,
    includeChanges,
    onpreview,
    class: className,
  }: {
    sourceId: string;
    includeChanges: boolean;
    onpreview: (value: ui.PoolWorkspacePreview) => void;
    class?: ClassValue;
  } = $props();

  let preview = $state.raw<ui.PoolWorkspacePreview>();
  let error = $state("");
  let attempt = $state(0);

  $effect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void attempt;
    void previewWorkspace(sourceId, includeChanges, signal)
      .then((value) => {
        if (signal.aborted) return;
        preview = value;
        onpreview(value);
      })
      .catch((cause) => {
        if (!signal.aborted) error = cause instanceof Error ? cause.message : "Could not reach the worker.";
      });

    return () => controller.abort();
  });
</script>

<div
  class={["rounded-xl bg-zinc-950/4 px-3 py-2.5 text-base/6 wrap-anywhere sm:text-sm/6 dark:bg-white/5", className]}
  aria-live="polite"
>
  {#if error}
    <PoolError
      title="Could not preview the workspace"
      detail={error}
      retry={() => {
        error = "";
        attempt++;
      }}
    />
  {:else if preview}
    <div in:swap>
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 font-medium text-ink">
        <p>{includeChanges ? "Commit with local changes" : "Current commit only"}</p>
        <p class="min-w-0 select-text">
          {preview.branch || "Detached HEAD"}
          {#if preview.head}<code class="ml-1.5 font-normal text-muted">{preview.head.slice(0, 7)}</code>{/if}
        </p>
      </div>
      <p class="text-muted tabular-nums">
        {includeChanges ? "Local files" : "Excluded"} · {preview.changedFiles.toLocaleString()} changed · {preview.untrackedFiles.toLocaleString()}
        untracked
      </p>
      {#if includeChanges}
        <p class="text-muted">Only the current checkout includes local changes and untracked files.</p>
      {/if}
      {#if preview.excluded.length}
        <p class="mt-2 font-medium">These changes stay local.</p>
        <ul
          class="max-h-28 scroll-stable overflow-y-auto font-mono text-sm/5 whitespace-pre-wrap select-text sm:text-xs/5"
        >
          {#each preview.excluded as path (path)}<li>{path}</li>{/each}
        </ul>
      {/if}
    </div>
  {:else}
    <p class="flex items-center gap-2 text-muted"><Spinner />Checking the workspace…</p>
  {/if}
</div>
