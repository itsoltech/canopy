<script lang="ts">
  import { baselineLabel } from "./baseline.ts";
  import { Handle, Position, type NodeProps } from "@xyflow/svelte";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import { change, outcome, originName, parentOf, records, score } from "@canopy/ui/autoresearch";
  import { getBranchMap, type BranchNode } from "./tree.ts";

  let { data }: NodeProps<BranchNode> = $props();
  const map = getBranchMap();
  const trial = $derived(data.trial);
  const measured = $derived(map.run.config.mode === "measure");
  const sources = $derived(trial.sourceCount ?? trial.sources.length);
  const sourceCount = $derived(sources + " " + (sources === 1 ? "source" : "sources"));

  const count = $derived(
    map.run.trials.length.toLocaleString() + " " + (map.run.trials.length === 1 ? "hypothesis" : "hypotheses"),
  );

  const status = $derived(outcome(map.run, trial));
  const result = $derived(trial.metrics[map.metric]);
  const originTrial = $derived(data.parent ?? parentOf(records(map.run), trial));
  const parentScore = $derived(originTrial?.metrics[map.metric]);
  const difference = $derived(change(result, parentScore));
  const title = $derived(trial.index || !measured ? trial.hypothesis : baselineLabel(map.run));
  const origin = $derived(originName(map.run, trial.parentIndex));
  const label = $derived(originName(map.run, trial.index));
</script>

{#if data.parent}<Handle type="target" position={Position.Top} style="opacity:0" />{/if}
<button
  type="button"
  class={[
    "nodrag nopan pointer-events-auto grid size-full cursor-pointer grid-cols-1 bg-surface text-left shadow-sm focus-ring dark:shadow-none",
    data.titled
      ? "grid-rows-[auto_1fr] gap-1 rounded-lg px-2.5 py-2 text-xs/4"
      : data.compact
        ? "place-items-center rounded-lg px-1.5 py-1 text-xs/4"
        : "grid-rows-[auto_1fr_auto] gap-1.5 rounded-xl px-3.5 py-3",
    data.current
      ? "ring-2 ring-accent"
      : data.onPath
        ? "ring-1 ring-accent/65 hover:ring-accent"
        : "ring-1 ring-zinc-950/15 hover:ring-accent dark:ring-white/20 dark:hover:ring-accent",
  ]}
  aria-label={[label, title, trial.marked && "Pinned", status.label, measured && map.metric + " " + score(result)]
    .filter(Boolean)
    .join(" · ")}
  aria-pressed={data.current}
  title={[title, trial.index && origin, measured && map.metric + " · " + score(result)].filter(Boolean).join("\n")}
  onclick={() => map.choose(trial.index)}
>
  {#if data.titled}
    <span class="flex min-w-0 items-center justify-between gap-2 font-medium tabular-nums">
      <span class={["min-w-0 truncate", data.onPath ? "text-accent" : "text-muted"]}>
        {trial.index ? "#" + trial.index : measured ? "Baseline" : "Question"}
      </span>
      <span class={["min-w-0 truncate", textTones[status.tone]]}>
        {trial.index ? status.label : measured ? map.metric : count}
        {#if measured}
          · {score(result)}{/if}
      </span>
    </span>
    <span class="line-clamp-2 self-center text-sm/5 wrap-anywhere">{title}</span>
  {:else if data.compact}
    <span class={["max-w-full truncate font-medium", data.onPath ? "text-accent" : "text-muted"]}
      >{trial.index ? (trial.index > 99999 ? "#" + trial.index : label) : measured ? "Baseline" : "Question"}</span
    >
    {#if measured}
      <strong class="max-w-full truncate text-sm/5 font-semibold tabular-nums">{score(result)}</strong>
    {:else}
      <span class="max-w-full truncate">{trial.index ? sourceCount : count}</span>
    {/if}
    {#if trial.index || (status.label !== label && measured)}
      <span class={["max-w-full truncate", textTones[status.tone]]}>{status.label}</span>
    {/if}
  {:else}
    <span class="flex items-center justify-between gap-1 text-xs/5 tabular-nums">
      <span class={["flex items-center gap-1 font-medium", data.onPath ? "text-accent" : "text-muted"]}>
        <Icon name={trial.marked ? "star" : trial.index ? "git-branch" : "flag"} tone="inherit" size="sm" />{label}
      </span>
      {#if status.label !== label && (trial.index || measured)}<Badge compact tone={status.tone}
          >{trial.pruned ? "Screened out" : status.label}</Badge
        >{/if}
    </span>
    <span class="line-clamp-2 self-center text-sm/5 font-medium wrap-anywhere">{title}</span>
    <span class="flex items-baseline justify-between gap-2 text-xs/5 tabular-nums">
      {#if measured}
        <span class="truncate text-base/5 font-semibold">{score(result)}</span>
        {#if difference}
          <span class="truncate text-muted"
            >{difference} vs {originTrial?.index ? "#" + originTrial.index : "baseline"}</span
          >
        {:else if trial.index}
          <span class="truncate text-muted">{originTrial ? "From " : ""}{origin}</span>
        {:else}
          <span class="truncate text-muted">{map.metric}</span>
        {/if}
      {:else if trial.index}
        <span class={textTones[status.tone]}>{sourceCount}</span>
        <span class="truncate text-muted"
          >{originTrial ? "From " : ""}{originTrial?.index === 0 ? "question" : origin}</span
        >
      {:else}
        <span class="text-muted">{count}</span>
      {/if}
    </span>
  {/if}
</button>
<Handle type="source" position={Position.Bottom} style="opacity:0" />
