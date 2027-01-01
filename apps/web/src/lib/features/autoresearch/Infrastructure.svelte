<script lang="ts">
  import type { ResearchNode, ResearchRun } from "@canopy/domain/autoresearch";
  import { cost } from "@canopy/domain/pool-editor";
  import { originName } from "@canopy/ui/autoresearch";
  import type { ResearchIndex } from "@canopy/ui/autoresearch-explorer";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import { textTones, type Tone } from "#lib/shared/ui/tone.ts";
  import AgentRoles from "./AgentRoles.svelte";
  import FileTransfer from "./FileTransfer.svelte";
  import SavedFiles from "./SavedFiles.svelte";
  import type { RunFiles } from "./saved-files.ts";

  let {
    run,
    index,
    current,
    choose,
    saved,
    class: className,
  }: {
    run: ResearchRun;
    index: ResearchIndex;
    current: number | undefined;
    choose: (id: number) => void;
    saved: RunFiles;
    class?: ClassValue;
  } = $props();

  const states: Record<ResearchNode["status"], { label: string; tone: Tone }> = {
    ready: { label: "Ready", tone: "emerald" },
    waiting: { label: "Waiting", tone: "amber" },
    measuring: { label: "Measuring", tone: "sky" },
    transferring: { label: "Transferring files", tone: "violet" },
    offline: { label: "Offline", tone: "amber" },
    released: { label: "Released", tone: "neutral" },
    failed: { label: "Failed", tone: "rose" },
  };

  const fleet = $derived(run.config.fleet);
  const pool = $derived(fleet?.pool);
  const nodes = $derived(run.infrastructure?.nodes ?? []);
  const pending = $derived(run.infrastructure?.pending ?? []);

  const unassigned = $derived(
    pending.filter((id) => !nodes.some((node) => node.round === id) && !index.byId.get(id)?.workerId),
  );

  const live = $derived(run.status === "running" || run.status === "paused");
  const pair = $derived(nodes.length > 1);

  const working = $derived(
    nodes.filter((node) => node.status === "measuring" || node.status === "transferring").length,
  );

  const trials = $derived(run.trials);

  const history = $derived.by(() => {
    const rounds = new Map<string, number[]>();

    for (let i = trials.length - 1; i >= 0; i--) {
      const trial = trials[i]!;

      if (!trial.workerId) continue;
      const list = rounds.get(trial.workerId) ?? [];

      if (list.length === 3) continue;
      list.push(trial.index);
      rounds.set(trial.workerId, list);
    }

    return rounds;
  });

  function recent(node: ResearchNode) {
    const latest = history.get(node.workerId) ?? [];
    const ids = new Set<number>();

    if (node.round !== undefined) ids.add(node.round);

    if (current !== undefined && node.workerId && index.byId.get(current)?.workerId === node.workerId) ids.add(current);

    for (const round of latest) ids.add(round);

    return [...ids].slice(0, 3);
  }
</script>

{#snippet round(id: number, active = false)}
  {@const trial = index.byId.get(id)}
  {#if trial}
    <Button
      variant={active ? "secondary" : "ghost"}
      size="sm"
      class="aria-pressed:bg-accent/10 aria-pressed:text-accent"
      aria-pressed={current === id}
      aria-label={`View ${active ? "current " : ""}${id ? "round " + id : "baseline"}`}
      title={trial.hypothesis}
      onclick={() => choose(id)}>{active ? "Current · " : ""}{originName(run, id)}</Button
    >
  {:else}
    <span class="text-muted">{originName(run, id)}</span>
  {/if}
{/snippet}

<section class={["@container/workers grid min-w-0 grid-cols-1 gap-2 text-sm/5 wrap-anywhere tabular-nums", className]}>
  <Disclosure open summaryClass="py-1">
    {#snippet summary()}
      <span class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <strong class="font-medium">Infrastructure</strong>
        {#if live && nodes.length}
          <span class="text-muted"
            >{working.toLocaleString()} of {nodes.length.toLocaleString()}
            {nodes.length === 1 ? "worker active" : "workers active"}</span
          >
        {/if}
        {#if fleet}<span class="text-muted">Parallel trials · {fleet.parallelism.toLocaleString()}</span>{/if}
        {#if pending.length}
          <span class="text-muted">{pending.length.toLocaleString()} {live ? "pending" : "unfinished"}</span>
        {/if}
        {#if pool}
          <span class="min-w-0 text-muted">
            {#if pool.name}{pool.name} ·
            {/if}{pool.count.toLocaleString()}
            {pool.count === 1 ? "pool worker" : "pool workers"} · {cost(pool.maxCostUsd)} limit
          </span>
        {/if}
      </span>
    {/snippet}
    <div class="grid min-w-0 grid-cols-1 pt-2">
      <div class="grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-divider bg-surface p-3">
        <h2 class="flex items-start gap-2 font-medium">
          <span class="flex h-lh items-center"><Icon name="user-group" /></span>
          Agents on {run.workerName}
        </h2>
        <AgentRoles config={run.config} class="@lg/workers:grid-cols-2" />
        {#if unassigned.length}
          <div class="flex flex-wrap items-center gap-1 border-t border-divider pt-2">
            <span class="text-muted">{live ? "Awaiting a worker" : "Unfinished trials"}</span>
            {#each unassigned as id (id)}{@render round(id)}{/each}
          </div>
        {/if}
      </div>
      <ul
        role="list"
        aria-label="Workers"
        class={["grid min-w-0 grid-cols-1 pl-3", pair && "@2xl/workers:grid-cols-2 @2xl/workers:pl-0"]}
      >
        {#each nodes as node, i (node.leaseId || node.workerId || i)}
          {@const state = states[node.status]}
          {@const rounds = recent(node)}
          {@const selected = current !== undefined && rounds.includes(current)}
          {@const active = node.status === "measuring" || node.status === "transferring"}
          <li class={["flex min-w-0", pair && i % 2 === 0 && "@2xl/workers:flex-row-reverse"]}>
            <div
              class={["relative w-5 shrink-0", pair && i % 2 === 0 && "@2xl/workers:-scale-x-100"]}
              aria-hidden="true"
            >
              <div
                class={[
                  "absolute left-0 w-px bg-muted/40",
                  i === nodes.length - 1 ? "h-1/2" : i === nodes.length - 2 ? "h-full @2xl/workers:h-1/2" : "h-full",
                  i % 2 === 1 && "@2xl/workers:hidden",
                ]}
              ></div>
              <svg class="absolute inset-0 size-full overflow-visible">
                <line x1="0" x2="100%" y1="50%" y2="50%" class="stroke-muted/40" />
                <circle cx="100%" cy="50%" r="3" class={["fill-current", textTones[state.tone]]} />
              </svg>
            </div>
            <div class="grid min-w-0 flex-1 grid-cols-1 py-1.5">
              <div
                class={[
                  "grid min-w-0 grid-cols-1 content-start gap-1 rounded-lg border px-3 py-2",
                  selected ? "border-accent" : "border-divider",
                ]}
              >
                <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h3 class="flex min-w-0 items-start gap-1.5 font-medium">
                    <span class="flex h-lh items-center"><Icon name={node.pool ? "server" : "computer-desktop"} /></span
                    >
                    <span class="min-w-0">{node.name}</span>
                  </h3>
                  <span class={["flex items-center gap-1.5", textTones[state.tone]]}>
                    <StatusDot tone={state.tone} active={live && active} />{state.label}
                  </span>
                </div>
                <div class="flex flex-wrap gap-x-3 text-muted">
                  <span
                    >{node.pool
                      ? "Pool worker"
                      : node.workspaceId === run.config.workspaceId
                        ? "Primary worker"
                        : "Project worker"}</span
                  >
                  <span>{node.completed.toLocaleString()} completed</span>
                  {#if node.costUsd !== undefined}<span>Estimated cost · {cost(node.costUsd)}</span>{/if}
                </div>
                {#if node.transferredBytes || node.reusedBytes || fleet?.inputs?.length || fleet?.outputPaths.length}
                  <FileTransfer transferred={node.transferredBytes} reused={node.reusedBytes} />
                {/if}
                {#if rounds.length}
                  <div class="flex flex-wrap items-center gap-1">
                    {#each rounds as id (id)}{@render round(id, live && id === node.round)}{/each}
                  </div>
                {/if}
              </div>
            </div>
          </li>
        {/each}
      </ul>
    </div>
  </Disclosure>
  {#if fleet?.inputs?.length}
    {@const inputs = fleet.inputs}
    <Disclosure summaryClass="py-1 font-medium">
      {#snippet summary()}Input files ({inputs.length.toLocaleString()}){/snippet}
      <SavedFiles {saved} index={-1} files={inputs} class="pt-2" />
    </Disclosure>
  {/if}
</section>
