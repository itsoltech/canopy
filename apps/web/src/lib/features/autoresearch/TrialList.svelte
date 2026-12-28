<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { MediaQuery } from "svelte/reactivity";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { initialTrial } from "@canopy/ui/autoresearch";
  import { researchIndex, type BranchScope } from "@canopy/ui/autoresearch-explorer";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";

  import type { ResearchApi } from "./api.ts";
  import AgentRoles from "./AgentRoles.svelte";
  import BranchExplorer from "./BranchExplorer.svelte";
  import CompareTrials from "./CompareTrials.svelte";
  import Hypotheses from "./Hypotheses.svelte";
  import Infrastructure from "./Infrastructure.svelte";
  import ParetoFrontier from "./ParetoFrontier.svelte";
  import RunSummary from "./RunSummary.svelte";
  import RunHighlights from "./RunHighlights.svelte";
  import TrialInspector from "./TrialInspector.svelte";
  import { savedFiles } from "./saved-files.ts";

  let {
    run,
    api,
    tab,
    explore,
    class: className,
  }: {
    run: ResearchRun;
    api: ResearchApi;
    tab: "Overview" | "Hypotheses" | "Setup";
    explore: () => void;
    class?: ClassValue;
  } = $props();

  const narrow = new MediaQuery("(width < 48rem)");

  const index = $derived(researchIndex(run));
  const saved = untrack(() => savedFiles(api, run.id));

  const historical = $derived(
    run.trials.some((trial) => trial.index > 0) && !run.trials.some((trial) => trial.parentIndex !== undefined),
  );

  let choice = $state<string>();
  const view = $derived(historical ? "list" : (choice ?? (narrow.current ? "list" : "map")));
  let metric = $state(untrack(() => run.config.metric));
  let selected = $state<number>();
  const current = $derived((selected !== undefined && index.byId.get(selected)) || initialTrial(run));
  let scopes = $state.raw<BranchScope[]>([]);
  let inspector = $state<HTMLDivElement>();
  let explorer = $state<HTMLDivElement>();
  let busy = $state<number>();
  let failed = $state(false);
  let pair = $state.raw<readonly [number, number]>();
  let browser = $state<Hypotheses>();

  // Keep the round being read when a new one arrives. Follow the latest until the explorer opens.
  $effect(() => {
    if (tab === "Hypotheses" && selected === undefined && current) selected = current.index;
  });

  const options = $derived([
    {
      value: "map",
      label: "Branch map",
      disabled: historical,
      reason: historical ? "This run has no recorded branches." : undefined,
    },
    { value: "list", label: "List" },
  ]);

  async function choose(id: number, inspect = true) {
    selected = id;

    if (view === "list" && scopes.length) scopes = [];

    if (tab !== "Hypotheses") explore();
    await tick();
    inspector?.scrollTo({ top: 0 });

    if (inspect && inspector && inspector.getBoundingClientRect().top > window.innerHeight * 0.65)
      inspector.scrollIntoView({ block: "start" });
  }

  function jump(id: number) {
    if (!historical && view !== "list") scopes = index.trials.length > 24 ? [{ around: id }] : [];
    browser?.reveal(id);
    void choose(id);
  }

  async function focus(id: number, best = false, target = id) {
    if (tab !== "Hypotheses") explore();
    choice = "map";
    scopes = [best || index.size(id) === 1 ? { pathTo: id } : { root: id }];
    selected = target;
    await tick();
    inspector?.scrollTo({ top: 0 });
    explorer?.scrollIntoView({ block: explorer.clientHeight > window.innerHeight ? "start" : "nearest" });
  }

  function compare(t: ResearchTrial) {
    const other = [current, index.parent(t.index), index.best, run.trials[0], run.trials.at(-1)].find(
      (candidate) => candidate && (candidate.index || run.config.mode === "measure") && candidate.index !== t.index,
    );

    if (other) pair = [other.index, t.index];
  }

  async function pin(t: ResearchTrial) {
    if (busy !== undefined) return;
    busy = t.index;
    failed = false;

    try {
      await api.mark(run.id, t.index, !t.marked);
    } catch {
      failed = true;
    } finally {
      busy = undefined;
    }
  }
</script>

{#if tab === "Overview"}
  <section class={["grid min-w-0 grid-cols-1 gap-5 empty:hidden", className]}>
    {#if run.report}
      <div class="grid max-w-3xl min-w-0 grid-cols-1 gap-2">
        <h2 class="text-base/6 font-semibold">Research report</h2>
        <Markdown text={run.report} />
      </div>
    {/if}
    {#if current}
      {#if run.config.mode === "measure"}
        <RunSummary {run} {current} choose={jump} bind:metric />
        {#if run.config.objectives?.length}<ParetoFrontier {run} choose={jump} />{/if}
      {/if}
      <RunHighlights {run} {index} choose={jump} {focus} />
      {#if run.config.mode === "sources"}
        <RunSummary {run} {current} choose={jump} bind:metric />
      {/if}
    {/if}
    {#if run.infrastructure || run.config.fleet}
      <Infrastructure {run} {index} {saved} current={current?.index} choose={jump} />
    {:else if run.config.assignments?.length}
      <AgentRoles config={run.config} class="@lg:grid-cols-2" />
    {/if}
  </section>
{:else if tab === "Hypotheses"}
  {#if current}
    <section class={["grid min-w-0 grid-cols-1 gap-3", className]}>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <SegmentedChoice label="Hypothesis view" {options} bind:value={() => view, (value) => (choice = value)} />
        {#if historical}
          <p class="text-sm/5 text-muted">This run has no recorded branches.</p>
        {:else}
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs/5 text-muted">
            {#if view === "map" && index.trials.length > 1}
              <span>{index.leaves.toLocaleString()} {index.leaves === 1 ? "branch" : "branches"}</span>
            {/if}
            {#if run.config.mode === "measure"}
              {#if metric !== run.config.metric}<span>Decisions use {run.config.metric}</span>{/if}
              {#if index.best && index.bestPath.size > 1}
                <Button icon="git-branch" size="sm" onclick={() => index.best && focus(index.best.index, true)}
                  >Show best path</Button
                >
              {/if}
            {:else if current.index}
              <Button icon="git-branch" size="sm" onclick={() => current && focus(current.index, true)}
                >Show path to #{current.index}</Button
              >
            {/if}
          </div>
        {/if}
      </div>
      {#if failed}<Alert tone="error">Could not save the pin. Refresh the run and try again.</Alert>{/if}
      <div
        bind:this={explorer}
        class="grid min-w-0 scroll-mt-11 grid-cols-1 grid-rows-[minmax(21rem,50dvh)_auto] overflow-clip rounded-xl border border-divider @3xl:grid-cols-[minmax(0,1fr)_minmax(21rem,35%)] @3xl:grid-rows-[clamp(28rem,calc(100dvh-19rem),60rem)]"
      >
        {#if view === "map"}
          <BranchExplorer {run} {index} {current} {metric} {choose} bind:scopes />
        {:else}
          <Hypotheses {run} {index} {current} {metric} {choose} {busy} {pin} {compare} bind:this={browser} />
        {/if}
        <div
          class="min-h-0 min-w-0 scroll-mt-11 border-t border-divider @3xl:overflow-y-auto @3xl:border-t-0 @3xl:border-l"
          bind:this={inspector}
        >
          <TrialInspector {run} {index} {saved} {current} {busy} {pin} {compare} {focus} choose={jump} />
        </div>
      </div>
      {#if pair}<CompareTrials {run} {index} {pair} close={() => (pair = undefined)} />{/if}
    </section>
  {:else}
    <p class="text-muted">No hypotheses yet</p>
  {/if}
{/if}
