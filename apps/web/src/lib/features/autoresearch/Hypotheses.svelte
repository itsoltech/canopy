<script lang="ts">
  import { baselineLabel } from "./baseline.ts";
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import { change, originName, outcome, missedLimit, score } from "@canopy/ui/autoresearch";
  import { trialPage, type ResearchIndex, type TrialFilter, type TrialSort } from "@canopy/ui/autoresearch-explorer";
  import TrialPin from "./TrialPin.svelte";

  let {
    run,
    index,
    current,
    metric,
    choose,
    pin,
    busy,
    compare,
    class: className,
  }: {
    run: ResearchRun;
    index: ResearchIndex;
    current: ResearchTrial;
    metric: string;
    choose: (index: number) => void;
    pin: (trial: ResearchTrial) => void;
    busy: number | undefined;
    compare: (trial: ResearchTrial) => void;
    class?: ClassValue;
  } = $props();

  const measured = $derived(run.config.mode === "measure");

  const filters = $derived([
    { value: "all", label: "All results" },
    { value: "marked", label: "Pinned" },
    ...(measured
      ? [
          { value: "bestPath", label: "Best path" },
          { value: "eligible", label: "Eligible" },
          { value: "improved", label: "Improved" },
          { value: "qualified", label: "Meets limit" },
          { value: "guardrail", label: "Outside limit" },
          { value: "rejected", label: "No new best" },
        ]
      : [
          { value: "supported", label: "Supported" },
          { value: "uncertain", label: "Uncertain" },
          { value: "contradicted", label: "Contradicted" },
        ]),
    { value: "pending", label: run.status === "running" || run.status === "paused" ? "Pending" : "Unfinished" },
  ]);

  const sorts = $derived([
    { value: "newest", label: "Newest first" },
    { value: "oldest", label: "Oldest first" },
    ...(measured
      ? [
          { value: "highest", label: "Highest first", description: metric },
          { value: "lowest", label: "Lowest first", description: metric },
          { value: "duration", label: "Longest first" },
        ]
      : [{ value: "sources", label: "Most sources" }]),
  ]);

  const pageSize = 25;
  let filter = $state<TrialFilter>("all");
  let query = $state("");
  let sort = $state<TrialSort>(untrack(() => (index.trials.length <= pageSize ? "oldest" : "newest")));

  let page = $state(
    untrack(() => {
      const position = index.trials.findIndex((t) => t.index === current.index);

      return Math.max(0, Math.floor((index.trials.length - position - 1) / pageSize));
    }),
  );

  let pageInput = $state(1);
  let list = $state<HTMLOListElement>();
  const result = $derived(trialPage(index, { query, filter, sort, metric, page, pageSize }));

  function go(number: number) {
    page = Math.max(0, Math.min(number, result.pages - 1));
    pageInput = page + 1;
    list?.scrollTo({ top: 0 });
  }

  function reset() {
    filter = "all";
    query = "";
    go(0);
  }

  export function reveal(id: number) {
    if (result.trials.some((trial) => trial.index === id)) return;
    const position = index.trials.findIndex((t) => t.index === id);

    if (position === -1) return;
    reset();

    if (sort !== "oldest") sort = "newest";
    go(Math.floor((sort === "newest" ? index.trials.length - position - 1 : position) / pageSize));
  }

  $effect(() => {
    const number = result.page;
    pageInput = number + 1;
  });

  $effect(() => {
    const id = current.index;
    const element = list;

    if (!element) return;
    void tick().then(() => {
      const row = element.querySelector<HTMLElement>(`[data-round="${id}"]`);

      if (!row) return;
      const bounds = element.getBoundingClientRect();
      const item = row.getBoundingClientRect();

      if (item.top < bounds.top || item.bottom > bounds.bottom) element.scrollTop += item.top - bounds.top;
    });
  });
</script>

<div class={["@container/list flex min-h-0 min-w-0 flex-col", className]}>
  <div class="grid min-w-0 grid-cols-1 gap-1 border-b border-divider bg-surface px-3 py-2">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div class="min-w-0 grow basis-40">
        <SearchField
          name="query"
          label="Search hypotheses or round numbers"
          placeholder="Search hypotheses or #42"
          bind:value={query}
          oninput={() => go(0)}
        />
      </div>
      <div class="flex max-w-full items-center gap-x-3 [&_button]:max-w-full">
        <Select
          inline
          name="result"
          aria-label="Filter results"
          options={filters}
          bind:value={filter}
          onchange={() => go(0)}
        />
        <Select inline name="sort" aria-label="Sort results" options={sorts} bind:value={sort} onchange={() => go(0)} />
      </div>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-1 text-xs/5 text-muted tabular-nums">
      <p role="status">{result.total.toLocaleString()} {result.total === 1 ? "result" : "results"}</p>
      {#if result.pages > 1}
        <form
          aria-label="Hypothesis pages"
          class="flex items-center gap-1"
          onsubmit={(e) => {
            e.preventDefault();
            go(Number.isInteger(pageInput) ? pageInput - 1 : result.page);
          }}
        >
          <IconButton
            size="sm"
            label="Previous page"
            icon="chevron-left"
            disabled={!result.page}
            onclick={() => go(result.page - 1)}
          />
          <div class="w-20">
            <Input
              type="number"
              name="page"
              aria-label="Page number"
              inputmode="numeric"
              min={1}
              max={result.pages}
              steppers={false}
              bind:value={pageInput}
              onchange={() => go(Number.isInteger(pageInput) ? pageInput - 1 : result.page)}
            />
          </div>
          <span>of {result.pages.toLocaleString()}</span>
          <IconButton
            size="sm"
            label="Next page"
            icon="chevron-right"
            disabled={result.page + 1 === result.pages}
            onclick={() => go(result.page + 1)}
          />
        </form>
      {/if}
    </div>
  </div>
  <ol
    bind:this={list}
    role="list"
    aria-label="Hypotheses"
    class="min-h-0 divide-y divide-divider overflow-y-auto overscroll-contain"
  >
    {#each result.trials as trial (trial.index)}
      {@const status = outcome(run, trial)}
      {@const missed = missedLimit(run.config, trial)}
      {@const parent = index.parent(trial.index)}
      {@const value = trial.metrics[metric]}
      {@const delta = change(value, parent?.metrics[metric])}
      {@const sources = trial.sourceCount ?? trial.sources.length}
      <li
        data-round={trial.index}
        class={[
          "flex items-start gap-1 border-l-[3px] pr-1",
          current.index === trial.index ? "border-accent bg-accent/5" : "border-transparent",
        ]}
      >
        <button
          type="button"
          aria-pressed={current.index === trial.index}
          class="grid min-w-0 flex-1 cursor-pointer grid-cols-1 gap-1.5 px-3 py-3 text-left focus-ring -outline-offset-2 hover:bg-hover"
          onclick={() => choose(trial.index)}
        >
          <span class="flex flex-wrap items-center justify-between gap-1.5 text-sm/5">
            <span class="flex flex-wrap items-center gap-1.5 font-medium">
              {originName(run, trial.index)}
              {#if trial.index && parent}
                <span class="flex items-center gap-1 text-xs/5 font-normal text-muted"
                  ><Icon name="git-branch" size="sm" />from {originName(run, parent.index)}</span
                >
              {:else if trial.index}
                <span class="text-xs/5 font-normal text-muted">Origin unknown</span>
              {/if}
            </span>
            {#if trial.index || (measured && status.label !== "Baseline")}<Badge tone={status.tone}
                >{status.label}</Badge
              >{/if}
          </span>
          <span class="line-clamp-2 font-medium text-pretty"
            >{!trial.index && measured ? baselineLabel(run) : trial.hypothesis}</span
          >
          {#if trial.prediction}<span class="line-clamp-2 text-sm/5 text-muted">Prediction · {trial.prediction}</span
            >{/if}
          <span class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm/5 text-muted tabular-nums">
            {#if trial.strategy}<span>Strategy · {trial.strategy}</span>{/if}
            {#if measured}
              {#if trial.workerName}<TruncatedText text={trial.workerName} />{/if}
              <span>{metric} <strong class="font-medium text-ink">{score(value)}</strong></span>
              {#if delta && parent}<span>{delta} vs {originName(run, parent.index)}</span>{/if}
              {#if missed}<span class={["line-clamp-2", textTones.amber]} title={missed}>{missed}</span>{/if}
              {#if sort === "duration"}<span>{trial.durationMs.toLocaleString()} ms</span>{/if}
            {:else if trial.index}
              {sources.toLocaleString()} {sources === 1 ? "source" : "sources"}
            {/if}
          </span>
        </button>
        {#if trial.index || measured}
          <div class="flex flex-col gap-1 pt-2 @lg/list:flex-row">
            <TrialPin {trial} {pin} {busy} />
            {#if run.trials.length > 1}
              <IconButton
                size="sm"
                label={`Compare ${originName(run, trial.index)}`}
                icon="arrows-right-left"
                onclick={() => compare(trial)}
              />
            {/if}
          </div>
        {/if}
      </li>
    {:else}
      <li class="grid justify-items-center gap-2 p-4 text-muted">
        <p>No matching hypotheses</p>
        <Button size="sm" onclick={reset}>Clear filters</Button>
      </li>
    {/each}
  </ol>
</div>
