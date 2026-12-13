<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { policyPauseExplanation } from "@canopy/client-state/failure-presentation";
  import { plural } from "@canopy/domain/humanize";
  import { onDestroy } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import FailureDetails from "#lib/features/failures/FailureDetails.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import GrowIn from "#lib/shared/ui/GrowIn.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { useThreadDirectory } from "../thread-directory.ts";

  let { turn, class: className }: { turn: ui.Turn; class?: ClassValue } = $props();

  const directory = useThreadDirectory();
  const review = $derived(directory.policyReview);

  type Panel = "request" | "reports" | "details";

  let panel = $state<Panel>();
  let loading = $state.raw<AbortController>();

  onDestroy(() => loading?.abort());

  async function toggle(next: Panel) {
    loading?.abort();
    panel = panel === next ? undefined : next;

    if (panel !== "request" || !review?.hasMore || review.text) return;

    const controller = new AbortController();
    loading = controller;

    try {
      await review.load(controller.signal);
    } finally {
      if (loading === controller) loading = undefined;
    }
  }
</script>

<div
  class={[
    "min-w-0 rounded-lg bg-amber-50 p-3 text-base/6 ring-1 ring-amber-600/20 ring-inset sm:text-sm/5 dark:bg-amber-400/10 dark:ring-amber-400/20",
    className,
  ]}
>
  <div class="flex flex-wrap items-center justify-between gap-x-2">
    <p role="status" class="flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200">
      <Icon name="pause" tone="inherit" />Work paused
    </p>
    <Button size="sm" variant="text" aria-expanded={panel === "details"} onclick={() => toggle("details")}>
      {panel === "details" ? "Hide details" : "Show details"}
    </Button>
  </div>
  <p class="text-pretty text-ink">{policyPauseExplanation}</p>
  <div class="flex flex-wrap items-center gap-2 pt-2 empty:hidden">
    {#if review?.text || review?.hasMore || panel === "request"}
      <Button
        size="sm"
        variant={panel === "reports" ? "ghost" : "secondary"}
        aria-expanded={panel === "request"}
        onclick={() => toggle("request")}>Review request</Button
      >
    {/if}
    {#if review?.reports.length}
      <Button
        size="sm"
        variant={panel === "reports" ? "secondary" : "ghost"}
        aria-expanded={panel === "reports"}
        onclick={() => toggle("reports")}
      >
        View {plural(review.reports.length, "report")}
      </Button>
    {/if}
  </div>
  {#if panel && (panel !== "reports" || review?.reports.length)}
    <GrowIn class="pt-2">
      {#key panel}
        <div class="max-h-48 overflow-auto rounded-md bg-surface p-2.5 text-ink">
          {#if panel === "details"}
            <FailureDetails
              message={turn.error}
              code={turn.errorCode}
              source={turn.errorSource}
              class="text-sm/5 sm:text-(length:--type-compact)/5"
            />
          {:else if panel === "reports"}
            <ul class="grid gap-3 wrap-anywhere select-text">
              {#each review?.reports ?? [] as report (report.id)}
                <li class="grid gap-1">
                  <p class="text-sm/5 font-medium text-muted sm:text-(length:--type-compact)/5">
                    {directory.thread(report.sourceThreadId)?.title || report.sender?.title || "Another thread"}
                  </p>
                  <p class="whitespace-pre-wrap">{report.messageText || "No message"}</p>
                </li>
              {/each}
            </ul>
          {:else if review?.text}
            <p class="wrap-anywhere whitespace-pre-wrap select-text">{review.text}</p>
          {:else if loading}
            <p role="status">Loading earlier messages…</p>
          {:else if review?.hasMore}
            <p role="alert">Could not load earlier messages. Check your connection and try again.</p>
          {:else}
            <p role="status">No earlier message from you</p>
          {/if}
        </div>
      {/key}
    </GrowIn>
  {/if}
</div>
