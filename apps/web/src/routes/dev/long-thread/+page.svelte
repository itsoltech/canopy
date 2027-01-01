<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { ui } from "@canopy/contracts";
  import { create } from "@bufbuild/protobuf";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import FeedRowView from "#lib/features/threads/components/FeedRowView.svelte";
  import {
    measureMount,
    measureScroll,
    measureStream,
    toEnd,
    type BenchResult,
  } from "#lib/features/threads/dev/bench.ts";
  import { longThreadSnapshot, streamingTurn } from "#lib/features/threads/dev/fixture.ts";
  import { benchmarkSession } from "#lib/features/threads/dev/session.ts";
  import { provideThreadDirectory } from "#lib/features/threads/thread-directory.ts";
  import { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import { FeedBuilder, feedEstimate, feedGroup, feedInserted, type FeedRow } from "#lib/features/threads/feed.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import VirtualFeed from "#lib/shared/ui/virtual/VirtualFeed.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  const snapshot = $derived(
    longThreadSnapshot({ turns: data.turns, inherited: data.inherited, answerRepeat: data.answerRepeat }),
  );

  const view = $derived.by(() => {
    const state = new ThreadState();
    state.apply(create(ui.ThreadUpdateSchema, { change: { case: "snapshot", value: snapshot } }));

    return state;
  });

  provideThreadDirectory({ currentId: "", thread: () => undefined, awaiting: () => false, goal: () => undefined });

  const working = $derived(view.running);
  let historyOpen = $state(false);
  let openWork = $state.raw<ReadonlySet<string>>(new Set());
  let openGroups = $state.raw<ReadonlySet<string>>(new Set());
  const builder = new FeedBuilder();

  const rows = $derived(
    builder.build({
      entries: view.ownEntries,
      turns: view.ownTurns,
      notices: view.notices,
      results: view.turnResults,
      steers: view.steers,
      steering: view.steering,
      working,
      forkSourceId: view.thread?.forkSourceThreadId,
      inheritedEntries: view.inheritedEntries,
      inheritedTurns: view.inheritedTurns,
      historyOpen,
      openWork,
      openGroups,
    }),
  );

  let generation = $state(0);
  let running = $state(false);
  let result = $state<BenchResult>();
  let feed = $state<{ keep: (key: string, options: { unfold: boolean }) => void }>();

  // Hydrated: the benchmark button works (the runner waits for this).
  $effect(() => {
    const session = benchmarkSession({
      reset: (snapshot) => {
        view.apply(create(ui.ThreadUpdateSchema, { change: { case: "snapshot", value: snapshot } }));
        generation++;
      },
      apply: (update) => view.apply(update),
      scroller: () => document.querySelector<HTMLElement>("[data-bench-scroller] [role=region]")!,
    });

    Object.assign(window, { __benchReady: true, __benchRun: run, __benchSession: session });

    return () => session.stop();
  });

  async function run() {
    running = true;
    const mountMs = await measureMount(() => generation++);
    const target = document.querySelector<HTMLElement>("[data-bench-scroller] [role=region]")!;
    const nodes = target.querySelectorAll("*").length;
    const scroll = await measureScroll(target);
    await toEnd(target);
    const live = streamingTurn(snapshot, 200);

    for (const update of live.start) view.apply(update);

    const stream = await measureStream(target, (i) => {
      const update = live.deltas[i];

      if (update) view.apply(update);

      return Boolean(update);
    });

    for (const update of live.finish) view.apply(update);
    result = {
      rows: rows.length,
      nodes,
      mountMs,
      deltaAvgMs: stream.avg,
      deltaP95Ms: stream.p95,
      afterStreamGap: stream.gap,
      scrollFrameAvgMs: scroll.avg,
      scrollFrameMaxMs: scroll.max,
      longFrames: scroll.long,
    };
    Object.assign(window, { __bench: result });
    running = false;
  }

  usePageTitle(() => ["Long thread benchmark"]);
</script>

<div class="flex h-full min-w-0 flex-col bg-surface">
  <TopBar>
    <Crumb>{view.thread?.title}</Crumb>
    {#snippet actions()}
      <Button size="sm" loading={running} onclick={run}>Run benchmark</Button>
    {/snippet}
  </TopBar>
  {#if result}
    <pre class="mx-4 rounded-lg bg-zinc-950/5 p-2 text-xs/5 dark:bg-white/5" data-bench-result>{JSON.stringify(
        result,
      )}</pre>
  {/if}

  <!-- Same structure as the thread page (the commit that added this route measured the one before virtualization). -->
  {#key generation}
    <div class="min-h-0 flex-1" data-bench-scroller>
      <VirtualFeed
        bind:this={feed}
        {rows}
        key={(row: FeedRow) => row.key}
        group={feedGroup}
        estimate={feedEstimate}
        inserted={feedInserted}
        label="Timeline"
        busy={working}
      >
        {#snippet row(row: FeedRow)}
          <FeedRowView
            {row}
            ontoggle={() => (historyOpen = !historyOpen)}
            onwork={(fold, rowKey) => {
              feed?.keep(rowKey, { unfold: true });
              openWork = openWork.has(fold)
                ? new Set([...openWork].filter((id) => id !== fold))
                : new Set([...openWork, fold]);
            }}
            ongroup={(key, rowKey) => {
              feed?.keep(rowKey, { unfold: true });
              openGroups = openGroups.has(key)
                ? new Set([...openGroups].filter((id) => id !== key))
                : new Set([...openGroups, key]);
            }}
          />
        {/snippet}
        {#snippet footer()}
          <div class="pt-2"><div class="h-28 rounded-2xl ring-1 ring-zinc-950/10 dark:ring-white/10"></div></div>
        {/snippet}
      </VirtualFeed>
    </div>
  {/key}
</div>
