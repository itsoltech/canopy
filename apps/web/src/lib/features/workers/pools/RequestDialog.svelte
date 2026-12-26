<script lang="ts">
  import { dockerHostLabel, fullRun } from "@canopy/domain/pool-editor";
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import GitSource from "./GitSource.svelte";
  import PoolDetails from "./PoolDetails.svelte";
  import PoolError from "./PoolError.svelte";
  import WorkspacePreview from "./WorkspacePreview.svelte";
  import PendingWorker from "./PendingWorker.svelte";
  import { poolSnapshot } from "./snapshot.svelte.ts";
  import BoatPreparation from "./BoatPreparation.svelte";
  import { automaticBoat, cost, hourlyRate, poolInfrastructure, requestWorker } from "./pools.ts";

  let {
    project,
    selected,
    committedOnly = false,
    onselect,
    onexited,
    class: className,
  }: {
    project: ui.Project;
    selected: string | undefined;
    /** A fresh worktree cannot use edits from the source checkout. */
    committedOnly?: boolean;
    onselect: (workspace: ui.Workspace, includeChanges: boolean) => void;
    onexited: () => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  let open = $state(true);

  const pools = poolSnapshot(() => open);

  const available = $derived(
    pools.value?.pools.filter(
      (entry) => entry.policy?.enabled && (!entry.projectIds.length || entry.projectIds.includes(project.id)),
    ) ?? [],
  );

  let poolId = $state("");
  const pool = $derived(available.find((entry) => entry.id === poolId) ?? available[0]);

  const capabilities = useGatewayCapabilities();
  const supportsGit = $derived(capabilities?.methods?.includes("PoolGit"));
  let method = $state("copy");
  const clone = $derived(method === "clone");
  let checkout = $state.raw<ui.PoolGitSettings>();

  const sources = $derived(
    project.workspaces.filter((workspace) => {
      const worker = overview.worker(workspace.workerId);

      return (
        workspace.projectId === project.id &&
        worker &&
        (clone || (worker.online && worker.workspaceCopy)) &&
        !worker.nodeId &&
        !pools.value?.leases.some((lease) => lease.workerId === workspace.workerId)
      );
    }),
  );

  let copySourceId = $state("");
  let returnId = $state("");
  const sourceId = $derived(clone ? returnId : copySourceId);

  const source = $derived(
    sources.find((item) => item.id === (sourceId || selected)) ?? (sourceId ? undefined : sources[0]),
  );

  const canRequest = $derived(!clone || supportsGit);
  let includeEdits = $state(false);
  const includeChanges = $derived(!committedOnly && includeEdits);
  let preview = $state.raw<ui.PoolWorkspacePreview>();
  let confirmed = $state(false);
  let request = $state.raw<ui.RequestPoolWorkerRequest>();
  let lease = $state.raw<ui.WorkerPoolLease>();
  let busy = $state(false);
  let error = $state("");

  // A checkout belongs to the project. Its return workspace can change without another remote check.
  const revision = $derived(clone ? checkout?.checkoutRevision : preview?.revision);
  const selection = $derived(JSON.stringify([pool?.id, pool?.revision, source?.id, includeChanges, method]));

  $effect.pre(() => {
    void selection;
    preview = undefined;

    if (!clone || !supportsGit) checkout = undefined;
  });

  $effect.pre(() => {
    void selection;
    void revision;
    void checkout?.revision;
    confirmed = false;
    request = undefined;
    error = "";
  });

  async function submit() {
    if (!pool || !source || !revision || !canRequest || !confirmed || busy || lease) return;
    busy = true;
    error = "";

    try {
      // A retry after a lost response must refer to the same worker.
      request ??= create(ui.RequestPoolWorkerRequestSchema, {
        poolId: pool.id,
        poolRevision: pool.revision,
        projectId: project.id,
        sourceWorkspaceId: source.id,
        includeChanges: !clone && includeChanges,
        gitHead: clone ? (checkout?.head ?? "") : "",
        revision,
        clientRequestId: crypto.randomUUID(),
      });
      lease = await requestWorker(request);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not reach the gateway.";

      if (cause instanceof HttpError && cause.status === 409) pools.reload();
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title="Request a worker on demand"
  description={project.name}
  {onexited}
  dismissible={!busy}
  class={className}
  stickyHeader
>
  {#if lease}
    {@const submitted = lease}
    <PendingWorker
      {project}
      initial={submitted}
      {open}
      onselect={(workspace) => {
        open = false;
        onselect(workspace, submitted.includeChanges);
      }}
    />
  {:else if pools.error}
    <PoolError title="Could not load worker pools" detail={pools.error} retry={() => pools.reload()} />
  {:else if !pools.value}
    <p role="status" class="text-base/6 text-muted sm:text-sm/6">Loading worker pools…</p>
  {:else}
    <fieldset disabled={busy} class="grid min-w-0 gap-4">
      {#if !pool}
        <div class="grid justify-items-start gap-2 text-base/6 sm:text-sm/6">
          <p class="font-medium">No pools available for this project</p>
          <ButtonLink href="/settings/workers#topic-pools" onclick={() => (open = false)}
            >Manage worker pools</ButtonLink
          >
        </div>
      {:else}
        <div class="grid min-w-0 gap-1.5">
          <Field label="Worker pool">
            <Select
              name="pool"
              value={pool.id}
              onchange={(id) => (poolId = id)}
              options={available.map((entry) => ({
                value: entry.id,
                label: entry.name,
                description: `${poolInfrastructure(entry)} · ${hourlyRate(entry)}`,
              }))}
            />
          </Field>
          <PoolDetails {pool} dockerHost={dockerHostLabel(pool, pools.value.dockerWorkers)} />
        </div>
      {/if}
      {#if supportsGit}
        <SegmentedChoice
          label="Project source"
          bind:value={method}
          options={[
            { value: "copy", label: "Copy workspace" },
            { value: "clone", label: "Clone via SSH" },
          ]}
        />
      {/if}
      {#if clone && supportsGit}
        <GitSource {project} onchange={(value) => (checkout = value)} />
      {:else if clone}
        <p role="status">SSH cloning is unavailable. Reopen this dialog to check the gateway.</p>
      {/if}
      {#if pool && !sources.length}
        <div class="grid gap-1 text-base/6 sm:text-sm/6">
          <p class="font-medium">{clone ? "No workspace for results" : "No source workspace available"}</p>
          <p class="text-muted">
            {#if clone}
              Add this project to a permanent worker on the same gateway.
            {:else}
              Connect a permanent worker with this project to the same gateway. Update the worker if it can’t copy
              files.
            {/if}
          </p>
        </div>
      {:else if pool && canRequest}
        <div class="grid min-w-0 gap-1.5">
          <Field label={clone ? "Workspace for results" : "Source workspace"}>
            <Select
              name="source"
              value={source?.id}
              onchange={(id) => {
                if (clone) returnId = id;
                else copySourceId = id;
              }}
              options={sources.map((item) => ({
                value: item.id,
                label: overview.worker(item.workerId)?.name ?? item.label,
                description: item.rootPath,
              }))}
            />
          </Field>
          {#if source}
            <p class="text-sm/5 wrap-anywhere text-muted select-text">{source.rootPath}</p>
            {#if clone && !overview.worker(source.workerId)?.online}
              <p class="text-sm/5 text-muted">This worker is offline. Connect it before transferring work back.</p>
            {/if}
          {/if}
        </div>
        {#if !clone}
          {#if committedOnly}
            <p class="text-sm/5 text-muted">
              Canopy copies the current Git commit. Local edits stay on the source worker.
            </p>
          {:else}
            <Checkbox
              name="includeChanges"
              label="Include local changes and untracked files"
              bind:checked={includeEdits}
            />
          {/if}
          {#if source}
            {#key selection}
              <WorkspacePreview sourceId={source.id} {includeChanges} onpreview={(value) => (preview = value)} />
            {/key}
          {/if}
        {/if}
        {#if source && (!clone || checkout?.head)}
          <div class="grid gap-1 text-sm/5">
            <p class="font-medium tabular-nums">
              {#if pool.hourlyUsd}
                Estimated full run ({pool.ttlMinutes.toLocaleString()} min) · {cost(fullRun(pool))}
              {:else}
                Without an hourly rate, the budget can’t limit worker costs.
              {/if}
            </p>
            {#if automaticBoat(pool)}<BoatPreparation />{/if}
            <p class="text-muted">
              The worker receives the agent profile’s endpoint key and secrets.
              {pool.driver === "docker" ? "Only use a Docker host you trust." : "Only use an environment you trust."}
              {#if clone}Canopy doesn’t scan this commit for secrets.{/if}
            </p>
          </div>
          <Checkbox
            name="confirmTransfer"
            label={clone ? `Clone this commit to “${pool.name}”` : `Copy the project to “${pool.name}”`}
            disabled={!revision}
            bind:checked={confirmed}
            description={clone
              ? "Check this commit before cloning."
              : "Move the thread back before deleting the worker."}
          />
        {/if}
      {/if}
      {#if error}<PoolError
          title="Could not confirm the request. Retry to check the same request."
          detail={error}
        />{/if}
    </fieldset>
  {/if}
  {#snippet footer()}
    {@const hasForm = !lease && pool && sources.length && canRequest}
    <DialogActions>
      <Button data-autofocus disabled={busy} onclick={() => (open = false)}>{hasForm ? "Cancel" : "Close"}</Button>
      {#if hasForm}
        <Button
          variant="primary"
          loading={busy}
          disabled={!confirmed || !revision || !source}
          onclick={() => void submit()}
        >
          {error ? "Retry request" : clone ? "Clone and start worker" : "Copy and start worker"}
        </Button>
      {/if}
    </DialogActions>
  {/snippet}
</Dialog>
