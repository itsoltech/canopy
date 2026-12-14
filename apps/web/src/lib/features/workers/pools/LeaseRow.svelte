<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import PoolError from "./PoolError.svelte";
  import WorkerAction from "./WorkerAction.svelte";
  import { canCancel, cost, workerState } from "./pools.ts";

  let {
    lease,
    pool,
    bots = [],
    workers = [],
    onchange,
    class: className,
  }: {
    lease: ui.WorkerPoolLease;
    pool: ui.WorkerPool | undefined;
    bots?: ui.PoolBot[];
    workers?: ui.PoolDockerWorker[];
    onchange: (lease: ui.WorkerPoolLease) => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const poolName = $derived(pool?.name ?? lease.poolId);
  const project = $derived(overview.project(lease.projectId)?.name ?? lease.projectId);

  const requester = $derived(
    lease.automationKind === "bot"
      ? bots.find((bot) => bot.id === lease.automationId)?.name
      : overview.threads.get(lease.automationId)?.title,
  );

  const worker = $derived(overview.worker(lease.workerId)?.name);

  const name = $derived(
    lease.trial ? "Worker test" : [project, worker ?? lease.id.slice(-8)].filter(Boolean).join(" · "),
  );

  const identity = $derived([poolName, name].join(" · "));

  const time = (ms: bigint) =>
    new Date(Number(ms)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

  const passed = $derived(lease.trial && lease.state === "deleted");
  const cancelled = $derived(lease.trial && lease.error === "Test cancelled." && lease.state === "failed");
  const failed = $derived(["missing", "failed"].includes(lease.state));
</script>

<div
  class={[
    "flex flex-wrap items-center justify-between gap-3 text-base/6 wrap-anywhere sm:text-sm/6",
    lease.trial ? "border-t border-divider pt-2" : "px-4 py-3.5",
    className,
  ]}
>
  <div class="min-w-0 grow basis-56">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span class="font-medium text-ink">{name}</span>
      <Badge
        compact
        tone={cancelled
          ? "neutral"
          : failed
            ? "rose"
            : passed || lease.state === "ready"
              ? "emerald"
              : canCancel(lease)
                ? "sky"
                : "neutral"}
      >
        {passed ? "Passed" : cancelled ? "Cancelled" : workerState(lease)}
      </Badge>
    </div>
    <p class="text-sm/5 text-muted tabular-nums">
      {[
        lease.trial ? (passed ? "Worker deleted" : "") : poolName,
        (lease.gitHead || lease.gitBranch) && "SSH",
        lease.gitBranch,
        lease.gitHead.slice(0, 7),
        lease.costUsd || pool?.hourlyUsd ? cost(lease.costUsd) + " estimated" : "No cost estimate",
      ]
        .filter(Boolean)
        .join(" · ")}
      {#if lease.expiresMs > 0n && !failed && lease.state !== "deleted"}
        · {lease.state === "stopped" ? "Retention ends" : "Runtime ends"} {time(lease.expiresMs)}
      {:else}
        · Updated {time(lease.updatedMs)}{/if}
    </p>
    {#if lease.automationKind}
      <p class="text-sm/5 text-muted">
        {lease.automationKind === "bot" ? "Bot" : "Agent thread"} · {requester || lease.automationId}
        · {#if lease.maxTaskUsd && pool?.hourlyUsd === 0}
          Task limit inactive ({cost(lease.maxTaskUsd)})
        {:else}
          {lease.maxTaskUsd ? cost(lease.maxTaskUsd) + " per task" : "No cost limit per task"}
        {/if}
      </p>
    {/if}
    {#if lease.trial}
      {#if failed && !cancelled}
        <PoolError
          class="mt-2"
          title="Test failed. Check the pool connection and agent profile before trying again."
          detail={lease.error}
        />
      {:else if lease.error && !cancelled && lease.error !== "Test cancelled."}
        <p class="text-muted">Check that Canopy can remove the test worker.</p>
      {/if}
    {:else if lease.state === "queued" && lease.error}
      <p class="mt-1 text-sm/5 text-muted">{lease.error}</p>
    {:else if lease.error || failed}
      <PoolError
        class="mt-2"
        title={lease.state === "stopped"
          ? "Check this worker for unsaved changes before deleting it."
          : "Worker needs attention. Check the pool on the gateway."}
        detail={lease.error}
      />
    {/if}
    {#if !lease.trial && lease.state === "stopped"}
      <p class="mt-1 text-sm/5 text-muted">
        {#if !pool}
          Restore the pool on the gateway to resume this worker.
        {:else if !pool.policy?.enabled}
          To resume this worker, open “Edit policy” and enable the pool.
        {:else}
          To recover your work, resume the worker and choose “Move to another worker…” in the thread menu.
        {/if}
      </p>
    {/if}
  </div>
  <div class="flex flex-wrap gap-2">
    {#if canCancel(lease)}
      <WorkerAction {lease} name={identity} action="cancel" {onchange} />
    {:else if !lease.trial && lease.state === "ready"}
      <WorkerAction {lease} name={identity} action="stop" {onchange} />
    {:else if !lease.trial && lease.state === "stopped"}
      <WorkerAction {lease} name={identity} {pool} {workers} action="resume" {onchange} />
    {/if}
    {#if !lease.trial && ["ready", "stopped", "warm"].includes(lease.state)}
      <WorkerAction {lease} name={identity} action="delete" {onchange} />
    {/if}
  </div>
</div>
