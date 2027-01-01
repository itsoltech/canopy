<script lang="ts">
  import { ArchivedThreadsPager, type ArchivedPageState } from "@canopy/client-state/archived-threads";
  import { visibleInThreadList } from "@canopy/client-state/sidebar-threads";
  import { ui } from "@canopy/contracts";
  import type { Action } from "@canopy/domain/automations";
  import { isEntityId, splitId } from "@canopy/domain/computers";
  import { retain, sameItems } from "@canopy/domain/same-items";
  import { byActivity } from "@canopy/domain/thread-activity";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { sharedRead } from "#lib/shared/queries.svelte.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";

  let {
    kind,
    value,
    onchange,
    class: className,
  }: {
    kind: Exclude<Action["kind"], "create">;
    value: string;
    onchange: (id: string) => void;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  const overview = useOverview();
  let open = $state(false);
  let query = $state("");
  let scope: string = $derived(kind === "restore" ? "archived" : "active");
  const archived = $derived(scope === "archived");
  const includeAutoresearch = $derived(devicePreferences.view.includeAutoresearch);

  function local(thread: ui.Thread | undefined): thread is ui.Thread {
    return (
      !!thread && !thread.nodeId && !thread.deletedAt && !thread.spawnedByAgent && thread.interactionRoute !== "parent"
    );
  }

  function detail(thread: ui.Thread) {
    return [overview.project(thread.projectId)?.name, overview.worker(thread.workerId)?.name, thread.id.slice(-8)]
      .filter(Boolean)
      .join(" · ");
  }

  // Saved archive targets can be outside the pages opened in the sidebar.
  const read = $derived(
    isEntityId(value) && !splitId(value).node && !overview.threads.has(value)
      ? sharedRead(`GetThread:${value}`, ui.GetThreadResponseSchema, `/api/threads/${encodeURIComponent(value)}`)
      : undefined,
  );

  const target = $derived(overview.threads.get(value) ?? read?.data?.thread);
  const selected = $derived(local(target) ? target : undefined);
  const pending = $derived(read && !read.snapshot.loaded && !read.snapshot.error);

  const label = $derived(
    selected
      ? selected.title || "Untitled thread"
      : pending
        ? "Loading thread…"
        : value
          ? "Choose another thread"
          : "Choose a thread",
  );

  let page = $state.raw<ArchivedPageState>();
  let retry = $state(0);

  const pager = new ArchivedThreadsPager(
    async (request, signal) => {
      const params = new URLSearchParams({ q: request.query, pageToken: request.pageToken });

      if (request.includeAutoresearch) params.set("includeAutoresearch", "true");

      for (const id of request.workerIds ?? []) params.append("workerId", id);
      const before = overview.threads;

      const result = decode(
        ui.ListArchivedThreadsResponseSchema,
        await requestJson("GET", `/api/threads/archived?${params}`, undefined, undefined, signal),
      );

      signal?.throwIfAborted();
      overview.remember([...result.threads, ...result.sideThreads].filter(local), before);

      return result;
    },
    (next) => (page = next),
  );

  let requestId = 0;
  const keepWorkers = retain<string[]>(sameItems);
  const workerIds = $derived(keepWorkers(overview.ownWorkers.map((worker) => worker.id)));

  $effect(() => {
    if (!open || !archived) return;
    page = undefined;
    const filter = { query, projectIds: [], workerIds, includeAutoresearch };
    const revision = `${overview.resyncs}:${retry}:${++requestId}`;
    const timer = setTimeout(() => void pager.refresh(filter, true, revision), query.trim() ? 200 : 0);

    return () => {
      clearTimeout(timer);
      pager.dispose();
    };
  });

  const items = $derived.by(() => {
    if (!archived)
      return [...overview.threads.values()]
        .filter(
          (thread) => local(thread) && thread.status !== "archived" && visibleInThreadList(thread, includeAutoresearch),
        )
        .sort(byActivity);

    if (!page) return [];

    return [...page.threads, ...page.sideThreads].flatMap((row) => {
      const thread = overview.liveThread(row);

      return local(thread) &&
        thread.status === "archived" &&
        thread.archivedBy !== "cascade" &&
        visibleInThreadList(thread, includeAutoresearch)
        ? [thread]
        : [];
    });
  });
</script>

{#snippet footer()}
  {#if archived && page?.error}
    <div class="flex items-center justify-between gap-2 text-sm/5">
      Couldn’t load archived threads.
      <Button size="sm" onclick={() => retry++}>Retry</Button>
    </div>
  {:else if archived && page?.nextPageToken}
    <Button size="sm" variant="ghost" loading={page.loading} onclick={() => void pager.more()}>Load more threads</Button
    >
  {/if}
{/snippet}

<div class={["grid min-w-0 grid-cols-1 gap-1.5", className]}>
  <label for={id} class="text-base/6 font-medium sm:text-sm/6">Thread</label>
  <SearchPicker
    bind:open
    bind:query
    footer={archived && (page?.error || page?.nextPageToken) ? footer : undefined}
    {items}
    {value}
    label="Choose a thread"
    searchLabel="Search threads"
    placeholder="Search threads"
    key={(thread) => thread.id}
    text={(thread) => thread.title + " " + detail(thread)}
    onselect={(thread) => onchange(thread.id)}
  >
    {#snippet trigger(props)}
      <PickerTrigger {...props} {id} icon="chevron-up-down" title={selected?.title} text={label} />
    {/snippet}
    {#snippet header()}
      <div class="p-2">
        <SegmentedChoice
          label="Thread list"
          bind:value={scope}
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
          ]}
        />
      </div>
    {/snippet}
    {#snippet option(thread, state)}
      <PickerRow
        title={thread.title || "Untitled thread"}
        detail={detail(thread)}
        selected={state.selected}
        class="w-full"
      />
    {/snippet}
    {#snippet empty(search)}
      {#if archived && (!page || page.loading)}Loading archived threads…
      {:else if search}No matching threads
      {:else if archived}No archived threads
      {:else}No active threads{/if}
    {/snippet}
  </SearchPicker>
  {#if selected}
    <TruncatedText
      text={[selected.status === "archived" && "Archived", detail(selected)].filter(Boolean).join(" · ")}
      class="text-sm/5 text-muted"
    />
  {:else if value && !pending}
    <p class="text-sm/5 text-muted">This thread is unavailable. Choose a local thread.</p>
  {/if}
</div>
