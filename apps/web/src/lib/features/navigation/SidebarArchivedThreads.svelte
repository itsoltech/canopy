<script lang="ts">
  import { untrack } from "svelte";
  import { ui } from "@canopy/contracts";
  import { expandProjectIds } from "@canopy/domain/projects";
  import { retain, sameItems } from "@canopy/domain/same-items";
  import type { Attachment } from "svelte/attachments";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { whenVisibleIdle } from "#lib/shared/idle.ts";
  import { useShell } from "./shell.ts";
  import { decode } from "#lib/shared/wire.ts";
  import { duration, expand, reorder, resizeHeightToContent, rise, stagger } from "#lib/shared/ui/motion.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import SidebarArchivedSkeleton from "./SidebarArchivedSkeleton.svelte";
  import SidebarArchivedThread from "./SidebarArchivedThread.svelte";
  import { ArchivedThreadsPager, changesArchived, type ArchivedPageState } from "@canopy/client-state/archived-threads";
  import SidebarThreadChildren from "./SidebarThreadChildren.svelte";
  import {
    collapsedArchivedThread,
    isArchivedSidebarThread,
    sidebarChildren,
    visibleInThreadList,
  } from "@canopy/client-state/sidebar-threads";

  let {
    current,
    query,
    workerIds,
    class: className,
  }: { current?: ui.Thread | undefined; query: string; workerIds: readonly string[]; class?: ClassValue } = $props();

  const overview = useOverview();
  const shell = useShell();
  const settings = useSettings();
  const projectIds = $derived(expandProjectIds(settings.sidebar.projectIds, overview.projectChoices));
  const includeAutoresearch = $derived(devicePreferences.view.includeAutoresearch);
  const filter = $derived({ projectIds, workerIds: [...workerIds], query, includeAutoresearch });
  const id = $props.id();
  const expanded = $derived(devicePreferences.view.archivedThreadsExpanded);

  const sticky = $derived(
    collapsedArchivedThread(
      current,
      expanded,
      overview.threads,
      projectIds,
      query,
      (id) => overview.project(id)?.name ?? "",
      workerIds,
      includeAutoresearch,
    ),
  );

  // Let the pager clear obsolete rows immediately. Only the network read waits for typing to stop.
  let search = untrack(() => query);
  let searchReadyAt = 0;

  const pager = new ArchivedThreadsPager(
    async (request, signal) => {
      if (request.query !== search) {
        search = request.query;
        searchReadyAt = search.trim() ? performance.now() + 250 : 0;
      }

      // A newer revision or disclosure change during the wait uses the same deadline.
      const delay = searchReadyAt - performance.now();

      if (delay > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        signal?.throwIfAborted();
      }

      const params = new URLSearchParams({
        q: request.query,
        pageToken: request.pageToken,
        countOnly: String(request.countOnly),
        includeAutoresearch: String(request.includeAutoresearch),
      });

      for (const id of request.projectIds) params.append("projectId", id);

      for (const id of request.workerIds ?? []) params.append("workerId", id);
      const before = overview.threads;

      const page = decode(
        ui.ListArchivedThreadsResponseSchema,
        await requestJson("GET", `/api/threads/archived?${params}`, undefined, undefined, signal),
      );

      signal?.throwIfAborted();
      overview.remember([...page.threads, ...page.sideThreads], before);

      return page;
    },
    (next) => (pageState = next),
  );

  let pageState: ArchivedPageState = $state.raw(pager.state);

  const retainRoots = retain<ui.Thread[]>(sameItems);

  const roots = $derived(
    retainRoots(
      pageState.threads
        .map((thread) => overview.liveThread(thread))
        .filter(isArchivedSidebarThread)
        .filter((thread) => visibleInThreadList(thread, includeAutoresearch)),
    ),
  );

  let revision = $state(0);
  const total = $derived(pageState.totalCount);

  // Rows shown before the latest ones arrived: a new batch (a page, the skeleton's replacement) rises in
  // with a light stagger from its own first row.
  const shown = { before: 0 };

  $effect(() => {
    shown.before = roots.length;
  });

  // Refresh the same number of loaded pages after lifecycle/title/project changes that reach the archive. Reconnects also
  // invalidate cursors; generations in the pager discard responses for an old filter or disclosure.
  $effect(() => {
    let timer: ReturnType<typeof setTimeout>;

    // Listeners run before the index applies the update, so it still holds the thread as it was.
    const unsubscribe = overview.subscribe(({ change }) => {
      if (change.case !== "thread" && change.case !== "project") return;

      if (change.case === "thread" && !changesArchived(change.value, (id) => overview.threads.get(id))) return;
      clearTimeout(timer);
      timer = setTimeout(() => revision++, 100);
    });

    return () => {
      unsubscribe();
      clearTimeout(timer);
      pager.dispose();
    };
  });

  $effect(() => {
    const selection = filter;
    const open = expanded;
    const version = `${overview.resyncs}:${revision}`;
    untrack(() => void pager.refresh(selection, open, version));
  });

  // Opening should find its first page already here: warm it once the sidebar is idle (again after the
  // count changes) and on intent (hover, focus). The pager skips it while its cached page is fresh.
  $effect(() => {
    if (expanded || !total || shell.sidebarHidden) return;

    return whenVisibleIdle(() => pager.prefetch(), 2000);
  });

  const prefetch = () => {
    if (!expanded) pager.prefetch();
  };

  const retry = () => void pager.refresh(filter, expanded, `${overview.resyncs}:${revision}`);

  function outgoing(event: Event & { currentTarget: HTMLElement }) {
    const node = event.currentTarget;
    node.inert = true;
    node.ariaHidden = "true";
  }

  function incoming(event: Event & { currentTarget: HTMLElement }) {
    const node = event.currentTarget;
    node.inert = false;
    node.removeAttribute("aria-hidden");
  }

  // The list and the card share one cell and cross over; each counts as present until its exit ends. The section pins
  // (sticky) while the card is there without the list, also while the card leaves: never next to the list, or a
  // pinned section as tall as the list would ride up over the threads.
  const present = $state({ list: false, card: false });
  const pinned = $derived(present.card && !present.list);

  const presence =
    (part: keyof typeof present): Attachment<HTMLElement> =>
    () => {
      present[part] = true;

      return () => {
        present[part] = false;
      };
    };
</script>

<!-- Nothing archived (and the open thread is not): no section at all, an empty "Archived · 0" only takes room.
     The section reaches the list's very edge (-mb-3 pb-3 over its pb-3) whether pinned or not, so pinning moves
     nothing, and a pinned one covers that edge (-bottom-3: sticky insets start inside the padding): no rows
     scroll by underneath. -->
{#if pageState.totalCount !== 0 || sticky || pageState.error}
  <section
    aria-label="Archived"
    data-archived-section
    data-sticky={pinned ? "true" : undefined}
    class={["-mb-3 pt-2 pb-3", pinned && "sticky -bottom-3 z-10 bg-panel", className]}
  >
    <h2>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        title={pageState.error || undefined}
        onpointerenter={prefetch}
        onfocus={prefetch}
        onclick={() => devicePreferences.setView({ archivedThreadsExpanded: !expanded })}
        class="sidebar-row-padding flex h-10 w-full items-center gap-1 rounded-lg text-sm font-medium text-zinc-500 focus-ring hover:bg-zinc-950/4 sm:h-9 sm:text-xs dark:text-zinc-400 dark:hover:bg-white/4"
      >
        <span>Archived ·</span>
        <span
          class="min-w-6 text-left tabular-nums"
          aria-live="polite"
          aria-atomic="true"
          aria-label={pageState.totalCount === undefined
            ? "Loading archived count"
            : `${pageState.totalCount} archived ${pageState.totalCount === 1 ? "thread" : "threads"}`}
          >{pageState.totalCount ?? "–"}</span
        >
        <Icon
          name="chevron-right"
          class={["t-acc-chevron ml-auto fill-zinc-400 dark:fill-zinc-500", expanded && "rotate-90"]}
        />
      </button>
    </h2>
    <!-- Overlap the outgoing sticky card and the entering list so their heights never add together. Neither stretches to
         the shared row, so each transition measures its own height, not the other's. -->
    <div {id} class="grid grid-cols-1">
      {#if expanded}
        <!-- The list mounts with what the pager has (usually the prefetched page) and expands to it; rows or
           pages that arrive later ease its height (t-resize-height) and rise in. -->
        <div
          class="col-start-1 row-start-1 min-w-0 self-start"
          transition:expand
          onoutrostart={outgoing}
          onintrostart={incoming}
          {@attach presence("list")}
        >
          <div class="t-resize-height" {@attach resizeHeightToContent}>
            <div>
              <ul
                role="list"
                aria-label="Archived threads"
                aria-busy={pageState.loading || !pageState.loaded}
                class="grid grid-cols-1 gap-0.5"
              >
                {#each roots as thread, index (thread.id)}
                  {@const { sides } = sidebarChildren(
                    pageState.sideThreads.filter(
                      (side) => side.parentThreadId === thread.id && visibleInThreadList(side, includeAutoresearch),
                    ),
                  )}
                  <li
                    class="min-w-0"
                    animate:reorder
                    in:rise={{ delay: stagger(Math.max(0, index - shown.before), 5) }}
                    out:expand
                  >
                    <SidebarArchivedThread {thread} current={current?.id === thread.id} />
                    {#if sides.active.length || sides.previous.length}
                      <SidebarThreadChildren {sides} title={thread.title} currentThreadId={current?.id} class="ml-5" />
                    {/if}
                  </li>
                {:else}
                  {#if (pageState.loading || !pageState.loaded) && !pageState.error}
                    <SidebarArchivedSkeleton rows={Math.min(total ?? 5, 5)} />
                  {:else if !pageState.error}<li
                      class="sidebar-row-padding py-2 text-sm/6 text-zinc-500 dark:text-zinc-400"
                    >
                      No archived threads{query ? ` matching “${query}”` : ""}.
                    </li>{/if}
                {/each}
              </ul>
              {#if pageState.nextPageToken && roots.length}
                <div class="flex h-10 items-center px-1 sm:h-9">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pageState.loading}
                    onclick={() => void pager.more()}
                    class="w-full">{pageState.loading ? "Loading…" : "Load more"}</Button
                  >
                </div>
              {/if}
            </div>
          </div>
        </div>
      {:else if sticky}
        <!-- Height and fade both ways: the header glides when the open thread stops (or starts) being archived. Outside
             a disclosure toggle it waits a beat, past the frame that renders the newly opened thread. -->
        <div
          data-archived-current
          class="col-start-1 row-start-1 min-w-0 self-start"
          transition:expand={{ delay: expanded || present.list ? 0 : duration("micro") }}
          onoutrostart={outgoing}
          onintrostart={incoming}
          {@attach presence("card")}
        >
          <SidebarArchivedThread thread={sticky} current />
        </div>
      {/if}
    </div>
    {#if pageState.error && expanded}
      <div class="sidebar-row-padding py-2 text-sm/6 text-zinc-500 dark:text-zinc-400">
        <p role="status">Could not load archived threads.</p>
        <Button variant="ghost" size="sm" onclick={retry}>Retry</Button>
      </div>
    {/if}
  </section>
{/if}
