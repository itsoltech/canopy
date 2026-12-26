<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { initialTrial } from "@canopy/ui/autoresearch";
  import { researchIndex, type BranchScope } from "@canopy/ui/autoresearch-explorer";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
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

  let { run, api, class: className }: { run: ResearchRun; api: ResearchApi; class?: ClassValue } = $props();

  const index = $derived(researchIndex(run));
  const saved = untrack(() => savedFiles(api, run.id));

  const historical = $derived(
    run.trials.some((trial) => trial.index > 0) && !run.trials.some((trial) => trial.parentIndex !== undefined),
  );

  let view = $state(untrack(() => (historical ? "list" : "map")));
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

  const options = $derived([
    {
      value: "map",
      label: "Branch map",
      disabled: historical,
      reason: historical ? "This run has no recorded branches." : undefined,
    },
    { value: "list", label: "Hypotheses" },
    ...(run.report ? [{ value: "report", label: "Report" }] : []),
  ]);

  async function choose(id: number, inspect = true) {
    selected = id;

    if (view === "list" && scopes.length) scopes = [];

    if (view === "report") view = historical ? "list" : "map";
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
    view = "map";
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

<section class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  {#if run.infrastructure || run.config.fleet}
    <Infrastructure {run} {index} {saved} current={current?.index} choose={jump} />
  {:else if run.config.assignments?.length}
    <AgentRoles config={run.config} class="@lg:grid-cols-2" />
  {/if}
  {#if current}
    <RunSummary {run} {current} choose={jump} bind:metric />
    {#if run.config.objectives?.length}<ParetoFrontier {run} choose={jump} />{/if}
    <RunHighlights {run} {index} choose={jump} {focus} />
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="max-w-full overflow-x-auto @max-2xs:[&_button]:px-2">
        <SegmentedChoice label="Research view" {options} bind:value={view} />
      </div>
      {#if historical}
        <p class="text-sm/5 text-muted">This run has no recorded branches.</p>
      {:else if view !== "report"}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs/5 text-muted">
          {#if view === "map" && index.trials.length > 1}
            <span>{index.leaves.toLocaleString()} {index.leaves === 1 ? "branch" : "branches"}</span>
          {/if}
          {#if run.config.mode === "measure" && metric !== run.config.metric}
            <span>Decisions use {run.config.metric}</span>
          {/if}
          {#if index.best && index.bestPath.size > 1}
            <Button icon="git-branch" size="sm" onclick={() => index.best && focus(index.best.index, true)}
              >Show best path</Button
            >
          {/if}
        </div>
      {/if}
    </div>
    {#if failed}<Alert tone="error">Could not save the pin. Refresh the run and try again.</Alert>{/if}
    {#if view !== "report"}
      <div
        bind:this={explorer}
        class="grid min-w-0 grid-cols-1 grid-rows-[minmax(24rem,54dvh)_auto] overflow-clip rounded-xl border border-divider @4xl:grid-cols-[minmax(0,1fr)_minmax(22rem,31%)] @4xl:grid-rows-[clamp(35rem,calc(100dvh-22rem),55rem)]"
      >
        {#if view === "map"}
          <BranchExplorer {run} {index} {current} {metric} {choose} bind:scopes />
        {:else}
          <Hypotheses {run} {index} {current} {metric} {choose} {busy} {pin} {compare} bind:this={browser} />
        {/if}
        <div
          class="min-h-0 min-w-0 border-t border-divider @4xl:overflow-y-auto @4xl:border-t-0 @4xl:border-l"
          bind:this={inspector}
        >
          <TrialInspector {run} {index} {saved} {current} {busy} {pin} {compare} {focus} choose={jump} />
        </div>
      </div>
    {/if}
  {/if}
  {#if run.report && (view === "report" || !current)}
    <div class="mx-auto w-full max-w-3xl pt-3" in:swap><Markdown text={run.report} /></div>
  {/if}
  {#if pair}<CompareTrials {run} {index} {pair} close={() => (pair = undefined)} />{/if}
</section>
