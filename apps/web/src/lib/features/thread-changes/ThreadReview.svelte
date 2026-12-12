<script lang="ts">
  import { snapshot } from "$app/navigation";
  import { timestampDate } from "@bufbuild/protobuf/wkt";
  import { ui } from "@canopy/contracts";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import { HttpError, requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import ChangeList from "./ChangeList.svelte";
  import ReviewStart from "./ReviewStart.svelte";
  import SaveReview from "./SaveReview.svelte";
  import { reviewTime } from "./review-time.ts";

  let { scope, class: className }: { scope: string; class?: ClassValue } = $props();
  const overview = useOverview();
  const controller = new AbortController();
  const { signal } = controller;

  let lastReview = $state<number>();
  let since = $state<number>();
  let through = $state<number>();
  let report = $state.raw<ui.GetThreadChangesResponse>();
  let loading = $state(true);
  let saving = $state(false);
  let loadError = $state("");
  let storageError = $state("");
  const saved = $derived(through !== undefined && lastReview !== undefined && through <= lastReview);
  let restored: { since?: number | undefined; lastReview?: number | undefined } | undefined;

  // Back from a source should keep the selected period, but always fetch current rows.
  snapshot({
    id: "thread-changes",
    capture: () => ({ scope, since: saved ? undefined : since, lastReview }),
    restore: (value) => {
      if (value.scope === scope) restored = value;
    },
  });

  async function load(start?: number) {
    since = start;
    loading = true;
    report = undefined;
    through = undefined;
    loadError = "";

    try {
      const body = start === undefined ? {} : { since: new Date(start).toISOString() };

      const payload = await requestJson("POST", "/api/threads/changes", body, undefined, signal, {
        "x-canopy-scope": scope,
      });

      if (signal.aborted) return;
      const response = decode(ui.GetThreadChangesResponseSchema, payload);

      if (!response.since || !response.through) throw new Error("Missing review period");
      since = timestampDate(response.since).getTime();
      through = timestampDate(response.through).getTime();
      report = response;
    } catch (error) {
      if (signal.aborted) return;
      loadError =
        error instanceof HttpError && error.status === 400
          ? "Choose an earlier start time."
          : "Check the connection and refresh the list.";
    } finally {
      loading = false;
    }
  }

  async function openReview() {
    try {
      lastReview = await reviewTime(scope);
    } catch {
      storageError = "Canopy couldn’t read your saved time. Choose a start time or use the last 24 hours.";
    }

    if (!signal.aborted) await load(restored?.lastReview === lastReview ? (restored?.since ?? lastReview) : lastReview);
  }

  async function save() {
    if (!report || report.truncated || through === undefined || saving || saved) return;
    saving = true;

    try {
      lastReview = await reviewTime(scope, through);
      storageError = "";
    } catch {
      storageError = "Canopy couldn’t save the start time. Allow storage on this device and try again.";
    } finally {
      saving = false;
    }
  }

  onMount(() => {
    void openReview();

    return () => controller.abort();
  });
</script>

<div class={["mx-auto grid max-w-3xl grid-cols-1 gap-6 px-4 py-4 sm:px-6 sm:py-6", className]}>
  <div class="grid gap-2">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex min-w-0 flex-auto items-center gap-1">
        <ReviewStart {since} saved={lastReview} disabled={loading || saving} onchange={load} class="w-full max-w-xs" />
        <IconButton
          icon="arrow-path"
          label="Refresh changes"
          {loading}
          disabled={saving}
          onclick={() => load(saved ? lastReview : since)}
        />
      </div>
      <SaveReview {saving} {saved} disabled={!report || report.truncated} onclick={save} />
    </div>
    <div class="grid gap-1 text-sm/5 text-pretty text-muted sm:text-xs/5" role="status">
      {#if loading}
        <p>Loading changes…</p>
      {:else if report?.truncated}
        <p>
          Showing only the {report.changes.length.toLocaleString()} latest changes. Choose a shorter period to save your start
          time.
        </p>
      {:else if saved && lastReview !== undefined}
        <p>Next time on this device, you’ll see changes since {formatLocalDateTime(new Date(lastReview))}.</p>
      {:else if through !== undefined}
        <p>
          Save {formatLocalDateTime(new Date(through))} as your next start time on this device. Unread threads stay unread.
        </p>
      {/if}
      {#if overview.computers.size}
        <p>Open linked computers separately to see their changes.</p>
      {/if}
    </div>
  </div>

  {#if storageError}<Alert tone="warning">{storageError}</Alert>{/if}
  {#if loadError}
    <Alert tone="error" title="Could not load changes">{loadError}</Alert>
  {:else if report?.changes.length}
    <ChangeList changes={report.changes} />
  {:else if report}
    <EmptyState title="No changes in this period" description="Choose an earlier start time to see older results." />
  {/if}
</div>
