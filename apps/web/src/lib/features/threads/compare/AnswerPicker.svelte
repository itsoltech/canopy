<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { ui } from "@canopy/contracts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import { formatDateTime } from "#lib/shared/format.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import AnswerList from "./AnswerList.svelte";
  import type { Comparison } from "./comparison.svelte.ts";
  import type { Side } from "./reviews.ts";

  let {
    comparison,
    side,
    onclose,
    class: className,
  }: {
    comparison: Comparison;
    side: Side;
    onclose: () => void;
    class?: ClassValue;
  } = $props();

  let open = $state(true);
  const { overview, projectId } = untrack(() => comparison);
  const controller = new AbortController();

  onDestroy(() => controller.abort());

  let token = $state<string | undefined>("");
  let fetching = $state(false);
  let failed = $state(false);
  const other = $derived(comparison.review[side === "A" ? "B" : "A"].threadId);
  let selected = $state(untrack(() => comparison.review[side].threadId));

  const options = $derived.by(() => {
    const pool = new Map(overview.threads);
    const original = comparison.loaded(side)?.thread;

    if (original && !pool.has(original.id)) pool.set(original.id, original);

    return [...pool.values()].filter(
      (thread) =>
        thread.projectId === projectId &&
        thread.id !== other &&
        !thread.deletedAt &&
        !(thread.nodeId && awayReason(overview.computer(thread.nodeId))),
    );
  });

  const current = $derived(options.find((thread) => thread.id === selected));

  async function archive() {
    fetching = true;
    failed = false;
    const before = overview.threads;
    const query = new URLSearchParams({ projectId, pageToken: token ?? "" });

    try {
      const result = decode(
        ui.ListArchivedThreadsResponseSchema,
        await requestJson("GET", `/api/threads/archived?${query}`, undefined, undefined, controller.signal),
      );

      if (controller.signal.aborted) return;
      overview.remember([...result.threads, ...result.sideThreads], before);
      token = result.nextPageToken || undefined;
    } catch {
      failed = true;
    } finally {
      fetching = false;
    }
  }
</script>

<Dialog bind:open title="Choose answer {side}" size="lg" onexited={onclose} class={className}>
  <div class="grid min-w-0 gap-4">
    <Field label="Thread">
      <SearchPicker
        label="Choose a thread"
        searchLabel="Search threads"
        items={options}
        key={(thread) => thread.id}
        text={(thread) => thread.title || thread.id}
        value={current?.id}
        onselect={(thread) => (selected = thread.id)}
      >
        {#snippet trigger(props)}
          <PickerTrigger
            {...props}
            icon="chevron-up-down"
            text={current ? current.title || current.id : "Choose a thread"}
          />
        {/snippet}
        {#snippet option(thread, state)}
          <PickerRow
            title={thread.title || thread.id}
            detail={formatDateTime(thread.lastActivityAt)}
            status={thread.status === "archived" ? "Archived" : undefined}
            selected={state.selected}
          />
        {/snippet}
        {#snippet empty(query)}
          {query ? "No matching threads" : "No other threads in this project"}
        {/snippet}
        {#snippet footer()}
          {#if failed}<p role="alert">Could not load archived threads.</p>{/if}
          {#if token !== undefined}
            <Button loading={fetching} variant="ghost" onclick={archive}>
              {failed ? "Retry" : token ? "Load more archived threads" : "Include archived threads"}
            </Button>
          {:else}
            <p role="status" class="px-2 text-sm sm:text-xs">Includes archived threads</p>
          {/if}
        {/snippet}
      </SearchPicker>
    </Field>

    {#if current}
      {#key current.id}
        <AnswerList
          {projectId}
          threadId={current.id}
          active={comparison.review[side].ref}
          onselect={(answer) => {
            comparison.select(side, answer);
            open = false;
          }}
        />
      {/key}
    {/if}
    {#if comparison.review.choice || comparison.review.criteria.some((row) => row.pick)}
      <p class="text-sm/5 text-zinc-600 dark:text-zinc-400">Changing an answer clears your ratings and final choice.</p>
    {/if}
  </div>
</Dialog>
