<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { online } from "svelte/reactivity/window";
  import type { github } from "@canopy/contracts";
  import {
    canMarkReviewed,
    reviewStatus,
    sinceReviewFilter,
    reviewCheckpointRequest,
    checkpointHint,
    checkpointError,
  } from "@canopy/domain/github-read";
  import TaskMark from "#lib/features/threads/tasks/TaskMark.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { markReviewed } from "./api.ts";
  import { invalidations } from "./invalidations.ts";

  let {
    snapshot,
    files,
    disabled,
    filter,
    onfilter,
    class: className,
  }: {
    snapshot: github.PullRequestSnapshot;
    files: github.PullRequestFilesPage;
    disabled: boolean;
    filter: string;
    onfilter: (value: string) => void;
    class?: ClassValue;
  } = $props();

  const head = $derived(snapshot.summary?.headSha ?? "");
  const reviewed = $derived(files.reviewedSha ?? "");
  const comparing = $derived(filter === sinceReviewFilter);
  const current = $derived(head === reviewed);
  const canMark = $derived(canMarkReviewed(files, filter));
  const status = $derived(reviewStatus(files.comparisonState));

  const blocked = $derived(
    disabled || !online.current || snapshot.stale || files.page?.stale || files.page?.headSha !== head,
  );

  let saving = $state(false);
  let confirmed = $state.raw<github.PullRequestFilesPage>();
  let failed = $state(false);

  async function mark() {
    if (saving || blocked || !canMark) return;
    saving = true;
    failed = false;
    const request = reviewCheckpointRequest(snapshot, reviewed);

    try {
      const result = await markReviewed(request);
      failed = result.reviewedSha !== request.headSha;

      if (!failed) confirmed = files;
    } catch {
      failed = true;
    } finally {
      saving = false;
      invalidations.publish(`${request.pullRequestId}:files`);
    }
  }
</script>

<div class={["grid min-w-0 gap-1 border-b border-divider py-2 text-sm/5 sm:text-xs/5", className]}>
  <div class="flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <div role="status" class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {#if comparing && reviewed}
        <span class="font-mono" title={`${reviewed} → ${head}`}>{reviewed.slice(0, 7)} → {head.slice(0, 7)}</span>
      {:else if !comparing && reviewed}
        <span>Reviewed in Canopy <code title={reviewed}>{reviewed.slice(0, 7)}</code></span>
      {:else if !comparing}
        <span>{reviewStatus("first")}</span>
      {/if}
      {#if status}<span>{status}</span>{/if}
      {#if !comparing && reviewed && !current}
        <Button size="sm" variant="text" onclick={() => onfilter(sinceReviewFilter)}>Compare changes</Button>
      {/if}
    </div>
    <div class="ml-auto flex items-center gap-2">
      {#if current || canMark}
        <span class="flex size-4 shrink-0 items-center">
          {#if saving || current || confirmed === files}
            <TaskMark status={saving ? "in_progress" : "completed"} live={saving} />
          {/if}
        </span>
      {/if}
      {#if current && !comparing}
        <span>No new changes</span>
      {:else if canMark}
        {#if !comparing}<code title={head}>{head.slice(0, 7)}</code>{/if}
        <Button
          size="sm"
          aria-label={`Mark ${head.slice(0, 7)} as reviewed in Canopy`}
          disabled={blocked || saving || confirmed === files}
          title={checkpointHint}
          onclick={mark}>Mark as reviewed</Button
        >
      {:else if comparing}
        <Button size="sm" variant="ghost" onclick={() => onfilter("")}>Show all commits</Button>
      {/if}
    </div>
  </div>
  {#if failed && !current}
    <p role="alert" class="text-rose-700 dark:text-rose-400">{checkpointError}</p>
  {/if}
</div>
