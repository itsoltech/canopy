<script lang="ts">
  import { bots } from "@canopy/contracts";
  import { onDestroy, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { formatDateTime, isoDateTime } from "#lib/shared/format.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import RoutineRunRow from "./RoutineRunRow.svelte";

  let { botId, routine, class: className }: { botId: string; routine: bots.BotRoutine; class?: ClassValue } = $props();
  let runs = $state.raw<bots.BotRoutineRun[]>([]);
  let before = $state("");
  let loading = $state(true);
  let failed = $state(false);
  let older = $state(false);
  let request: AbortController | undefined;
  const updated = $derived(isoDateTime(routine.updatedAt));

  async function load(more = false) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    loading = true;
    older = more;
    failed = false;

    try {
      const query = more ? `?${new URLSearchParams({ before })}` : "";

      const body = await requestJson(
        "GET",
        `/api/bots/${botId}/routines/${routine.id}/runs${query}`,
        undefined,
        undefined,
        controller.signal,
      );

      if (controller.signal.aborted) return;
      const page = decode(bots.ListBotRoutineRunsResponseSchema, body);
      // Retain already loaded pages only when they join the refreshed page without a gap.
      const last = page.runs.at(-1);
      const overlap = !more && last && page.nextBefore ? runs.findIndex((run) => run.id === last.id) : -1;

      if (overlap >= 0 && overlap < runs.length - 1) {
        runs = [...page.runs, ...runs.slice(overlap + 1)];
      } else {
        runs = more ? [...runs, ...page.runs] : page.runs;
        before = page.nextBefore;
      }
    } catch {
      if (!controller.signal.aborted) failed = true;
    } finally {
      if (!controller.signal.aborted) loading = false;
    }
  }

  $effect(() => {
    void updated;
    untrack(() => void load());
  });

  onDestroy(() => request?.abort());
</script>

<div class={["min-w-0 text-base/6 wrap-anywhere sm:text-sm/5", className]}>
  <div class="grid gap-1 text-muted">
    <p>{routine.scheduleText} ({routine.timezone})</p>
    {#if !routine.enabled}<p>Paused</p>
    {:else if routine.nextRunAt}<p class="tabular-nums">
        Next run {formatDateTime(routine.nextRunAt, routine.timezone)}
      </p>{/if}
  </div>
  {#if routine.instructions}
    <Disclosure summaryClass="py-2 font-medium">
      {#snippet summary()}Instructions{/snippet}
      <p class="pb-2 pl-6 whitespace-pre-wrap">{routine.instructions}</p>
    </Disclosure>
  {/if}
  <div class="mt-4 flex items-center justify-between border-b border-divider pb-2">
    <h3 class="font-semibold">Run history</h3>
    <IconButton
      icon="arrow-path"
      size="sm"
      label="Refresh run history"
      spin={loading && !older}
      disabled={loading}
      onclick={() => void load()}
    />
  </div>
  {#if runs.length}
    <ol role="list" class="divide-y divide-divider">
      {#each runs as run, i (run.id)}
        <RoutineRunRow {run} timezone={routine.timezone} expanded={i === 0} />
      {/each}
    </ol>
  {/if}
  {#if failed}
    <div role="alert" class="flex flex-wrap items-center justify-between gap-2 py-3">
      <p>Couldn’t load {older ? "older runs" : "run history"}.</p>
      <Button size="sm" onclick={() => void load(older)}>Try again</Button>
    </div>
  {:else if !runs.length}
    {#if loading}<p role="status" class="flex items-center gap-2 py-4 text-muted"><Spinner />Loading runs…</p>
    {:else}<p class="py-4 text-muted">No runs yet</p>{/if}
  {:else if before}
    <Button size="sm" variant="ghost" loading={loading && older} disabled={loading} onclick={() => void load(true)}
      >Show older runs</Button
    >
  {/if}
</div>
