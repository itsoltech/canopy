<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import WorkerAction from "./WorkerAction.svelte";
  import PoolError from "./PoolError.svelte";
  import { workerState, canCancel } from "./pools.ts";
  import { poolSnapshot } from "./snapshot.svelte.ts";

  let {
    project,
    initial,
    open,
    onselect,
    class: className,
  }: {
    project: ui.Project;
    initial: ui.WorkerPoolLease;
    open: boolean;
    onselect: (workspace: ui.Workspace) => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  let finished = $state(false);

  const pools = poolSnapshot(() => open && !finished, 2000);

  let updated = $state.raw<ui.WorkerPoolLease>();
  const latest = $derived(pools.value?.leases.find((row) => row.id === initial.id));
  const lease = $derived(updated ?? latest ?? initial);

  const target = $derived(
    project.workspaces.find(
      (workspace) =>
        workspace.id === lease.workspaceId &&
        workspace.workerId === lease.workerId &&
        workspace.projectId === lease.projectId,
    ),
  );

  const missing = $derived(pools.value && !latest && !updated);

  const stopped = $derived(["stopped", "failed", "deleted", "missing", "deleting", "stopping"].includes(lease.state));

  const ready = $derived(lease.state === "ready");
  let delayed = $state<string>();
  let retry = $state(0);

  // The lease and the project travel on independent channels. Refetch once if the overview missed the event.
  $effect(() => {
    if (!open || finished || !ready) return;
    void retry;
    const controller = new AbortController();

    const timer = setTimeout(() => {
      void overview
        .resync(controller.signal, false)
        .then(() => {
          if (!controller.signal.aborted) delayed = "";
        })
        .catch((cause) => {
          if (!controller.signal.aborted) delayed = cause instanceof Error ? cause.message : "";
        });
    }, 3000);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  $effect(() => {
    if (!open || finished) return;

    if (stopped || missing) {
      finished = true;

      return;
    }

    if (lease.state !== "ready") return;

    if (target && overview.connection === "live" && overview.worker(target.workerId)?.online) {
      finished = true;
      onselect(target);
    }
  });
</script>

<div class={["grid gap-3 text-base/6 sm:text-sm/6", className]}>
  {#if missing}
    <PoolError title="Request no longer listed. Check the worker in Settings → Workers." detail="" />
  {:else if stopped}
    {#if lease.error || ["failed", "missing"].includes(lease.state)}
      <PoolError title="Worker unavailable. Check the pool in Settings → Workers." detail={lease.error} />
    {:else}
      <p role="status">
        {lease.state === "deleted" || lease.state === "deleting"
          ? "Request cancelled"
          : "Worker stopped. Resume it in Settings → Workers → Worker pools."}
      </p>
    {/if}
  {:else}
    <p role="status" class="flex items-center gap-2 font-medium">
      <Spinner />
      {lease.state === "ready" ? "Waiting for the workspace…" : workerState(lease)}
    </p>
    {#if lease.state === "queued" && lease.error}
      <p role="status" class="text-muted">{lease.error}</p>
    {/if}
    <p class="text-muted">
      Keep this open to select the worker when it’s ready. If you close it, the request continues in Settings → Workers
      → Worker pools.
    </p>
    {#if delayed !== undefined && ready}
      <PoolError
        title="Workspace unavailable. Check that the worker is online."
        detail={delayed}
        retry={() => {
          delayed = undefined;
          retry++;
        }}
      />
    {:else if pools.error}<PoolError
        title="Could not check the worker"
        detail={pools.error}
        retry={() => pools.reload()}
      />{/if}
    {#if canCancel(lease)}<div>
        <WorkerAction {lease} action="cancel" name={project.name} onchange={(result) => (updated = result)} />
      </div>{/if}
  {/if}
</div>
