<script lang="ts">
  import { ui } from "@canopy/contracts";
  import { retain, sameItems } from "@canopy/domain/same-items";
  import { byActivity, needsYou, workState } from "@canopy/domain/thread-activity";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { formatCount } from "#lib/shared/format.ts";
  import { sharedRead } from "#lib/shared/queries.svelte.ts";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import StartedThreadRow from "./StartedThreadRow.svelte";

  let { thread }: { thread: ui.Thread } = $props();
  const overview = useOverview();
  const sourceId = $derived(thread.startedByThreadId);
  const known = $derived(overview.threads.get(sourceId));

  // An archived source may be outside the pages loaded by the sidebar.
  const read = $derived(
    sourceId && !known
      ? sharedRead(`GetThread:${sourceId}`, ui.GetThreadResponseSchema, `/api/threads/${encodeURIComponent(sourceId)}`)
      : undefined,
  );

  const source = $derived(known ?? (read?.data?.thread && overview.liveThread(read.data.thread)));

  // Archiving an independent thread also stops its own side threads, including subagents.
  const sides = $derived.by(() => {
    const activity = new Map<string, "needs" | "active">();

    for (const side of overview.threads.values()) {
      if (!side.parentThreadId || side.deletedAt || side.status === "archived") continue;

      if (needsYou(side)) activity.set(side.parentThreadId, "needs");
      else if (!activity.has(side.parentThreadId) && workState(side) !== "idle")
        activity.set(side.parentThreadId, "active");
    }

    return activity;
  });

  const waitingForInput = (target: ui.Thread) => needsYou(target) || sides.get(target.id) === "needs";
  const keep = retain<ui.Thread[]>(sameItems);

  const started = $derived(
    keep(
      [...overview.threads.values()]
        .filter((t) => t.startedByThreadId === thread.id && !t.deletedAt && t.status !== "archived")
        .sort((a, b) => Number(waitingForInput(b)) - Number(waitingForInput(a)) || byActivity(a, b)),
    ),
  );

  const waiting = $derived(started.filter(waitingForInput).length);
</script>

{#if sourceId}
  <h2 class="px-2 py-0.5 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
    {thread.detachedFromSource ? "Detached from" : "Started by"}
  </h2>
  {#if source}
    <StartedThreadRow thread={source} origin />
  {:else}
    <p class="px-2 py-1 text-sm/5 text-zinc-500 dark:text-zinc-400">
      {read && !read.snapshot.loaded && !read.snapshot.error ? "Loading thread…" : "Original thread unavailable"}
    </p>
  {/if}
{/if}
{#if started.length}
  <Disclosure
    open
    align="center"
    summaryClass="min-h-9 px-2 py-1 text-sm/5 text-zinc-500 sm:min-h-8 sm:text-xs/5 dark:text-zinc-400 hover:bg-zinc-950/4 dark:hover:bg-white/4"
  >
    {#snippet summary()}
      <span class="flex flex-wrap gap-x-1 tabular-nums">
        <span>Threads started here ({formatCount(started.length)})</span>
        {#if waiting}<span class="whitespace-nowrap"
            >· {formatCount(waiting)} {waiting === 1 ? "needs" : "need"} input</span
          >{/if}
      </span>
    {/snippet}
    <ul
      role="list"
      aria-label="Threads started here"
      class="grid max-h-64 scroll-stable grid-cols-1 gap-0.5 overflow-y-auto overscroll-contain"
    >
      {#each started as target (target.id)}
        <li><StartedThreadRow thread={target} side={sides.get(target.id)} /></li>
      {/each}
    </ul>
  </Disclosure>
{/if}
{#if sourceId || started.length}
  <p class="px-2 py-1 text-sm/5 text-pretty text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
    Archiving a thread also archives the threads it started on the same gateway. Detached threads stay open.
  </p>
{/if}
