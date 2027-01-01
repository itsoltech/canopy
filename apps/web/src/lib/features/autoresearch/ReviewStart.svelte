<script lang="ts">
  import type { ResearchDraft } from "./drafts.svelte.ts";
  import { onDestroy } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { PermissionMode } from "@canopy/contracts";
  import { displayValidationSummary, reviewedSelection } from "@canopy/ui/autoresearch-plans";
  import { previewSettings } from "./planning.ts";
  import PermissionPicker from "#lib/features/threads/components/PermissionPicker.svelte";
  import { fullAutoAvailable, permissionKey, permissionLabel } from "#lib/features/threads/labels.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { missingRun, rejection, type ResearchApi } from "./api.ts";
  import AgentRoles from "./AgentRoles.svelte";
  import FleetReview from "./FleetReview.svelte";
  import type { RunSetup } from "./setup.svelte.ts";
  import Values from "./Values.svelte";

  let {
    api,
    setup,
    research,
    busy = $bindable(),
    focusIssue,
    class: className,
  }: {
    api: ResearchApi;
    setup: RunSetup;
    research: ResearchDraft;
    busy: boolean;
    focusIssue: () => void;
    class?: ClassValue;
  } = $props();

  type Preview = Awaited<ReturnType<ResearchApi["plans"]["validate"]>>;

  // Only the run uses these permissions. Keep them out of planner messages and saved templates.
  const draft = $derived({ ...setup.draft, permissionMode: setup.scenario ? undefined : setup.permissionMode });

  type Draft = typeof draft;

  let trusted = $state.raw<{ draft: Draft; destinations: string }>();
  let validated = $state.raw<{ draft: Draft; result: Preview }>();
  let issue = $state.raw<{ draft: Draft; message: string }>();
  let reviewing = $state(false);
  let starting = $state(false);
  const controller = new AbortController();

  // An overview refresh can replace a workspace or change a pool without editing the form.
  const destinations = $derived(
    setup.distributed
      ? JSON.stringify([
          setup.pool?.revision,
          ...[setup.place, ...setup.extras].map((place) => [place?.worker.id, place?.workspace.rootPath]),
        ])
      : "",
  );

  const consent = $derived({ draft, destinations });

  const unavailable = $derived(
    setup.mode === "sources" &&
      setup.worker &&
      !setup.worker.fullAccess &&
      draft.permissionMode === PermissionMode.FULL_ACCESS,
  );

  const approved = $derived(setup.mode === "sources" ? !unavailable : trusted === consent && !setup.accessIssue);
  const preview = $derived(approved && validated?.draft === draft ? validated.result : undefined);

  const available = $derived(
    setup.ready &&
      !setup.cacheIssue &&
      !setup.sourceIssue &&
      !setup.accessIssue &&
      !setup.fleetIssue &&
      (!setup.distributed || !setup.fleet.poolId || !!setup.pool),
  );

  onDestroy(() => controller.abort());

  function failure(cause: Error) {
    if (!missingRun(cause) || !(setup.branch || setup.cacheFromRunId || setup.fleet.reuse.length))
      return rejection(cause);
    validated = undefined;
    api.refreshHistory();

    return "An earlier run is unavailable. Check the baseline, starting cache and saved inputs.";
  }

  async function validate() {
    if (busy || !approved) return;
    issue = undefined;
    validated = undefined;
    const snapshot = draft;
    const config = setup.submit();

    if (!config || !available) {
      focusIssue();

      return;
    }

    busy = true;

    try {
      const requested = { ...config, permissionMode: snapshot.permissionMode };
      const result = await api.plans.validate(requested, controller.signal);

      if (snapshot !== draft || controller.signal.aborted) return;

      if (!reviewedSelection(requested, result.config)) {
        issue = { draft: snapshot, message: "The gateway did not validate all settings. Update Canopy and try again." };

        return;
      }

      validated = { draft: snapshot, result };
      reviewing = true;
    } catch (cause) {
      if (controller.signal.aborted) return;
      issue = {
        draft: snapshot,
        message:
          (cause instanceof Error && failure(cause)) ||
          "Could not validate this setup. Check the connection and try again.",
      };
    } finally {
      busy = false;
    }
  }

  async function start() {
    if (busy || !preview || !available || !reviewing) return;
    const snapshot = draft;
    const { config } = preview;
    issue = undefined;
    busy = true;
    starting = true;

    try {
      await research.start(api, config);
    } catch (cause) {
      if (controller.signal.aborted) return;
      issue = {
        draft: snapshot,
        message:
          (cause instanceof Error && failure(cause)) ||
          "Could not confirm the start. Check recent runs or retry with the same settings.",
      };
    } finally {
      starting = false;
      busy = false;
    }
  }
</script>

<section class={["grid min-w-0 grid-cols-1 gap-3 border-t border-divider pt-4", className]}>
  {#if !setup.scenario}
    <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <p class="font-medium">Agent permissions</p>
      <PermissionPicker
        modeOnly
        provider={setup.provider}
        fullAuto={fullAutoAvailable(setup.provider, setup.worker?.os)}
        value={permissionKey(setup.permissionMode)}
        disabled={busy || !setup.selected}
        onselect={(mode) => (setup.permissionOverride = PermissionMode[mode])}
      />
    </div>
    {#if unavailable}
      <Alert tone="error">This worker doesn’t allow Full access. Choose another permission mode or worker.</Alert>
    {/if}
  {/if}
  {#if setup.mode !== "sources"}
    {#if setup.scenario}
      <Alert tone="warning" title="Validation runs the worker’s configured command">
        The runner has local file and network access. The scenario file controls model costs and limits. Check the
        command and file before continuing.
      </Alert>
    {:else}
      <Alert tone="warning" title="Experiments need Full access">
        {#if draft.config?.containerImage}
          The worker runs the evaluator in an offline Docker container. Check the image, script and allowed file
          changes.
        {:else}
          The evaluator runs as the worker’s system user with local file and network access. Check the script and its
          dependencies.
        {/if}
        {#if setup.distributed && (setup.fleet.dataPaths.trim() || setup.fleet.reuse.length)}
          <p>
            Validation saves inputs on the primary worker. Starting shares them with the selected workers. Check each
            file for secrets.
          </p>
        {/if}
      </Alert>
    {/if}
    <Checkbox
      name="trust"
      disabled={!available || !draft.config}
      label={setup.scenario
        ? "I trust this scenario and the worker’s command"
        : draft.config?.mutablePaths?.length
          ? "I trust the evaluator and selected workers and allow the listed code changes"
          : setup.distributed
            ? "I trust the evaluator and selected workers"
            : "I trust this evaluator and its environment"}
      bind:checked={
        () => approved,
        (enabled) => {
          trusted = enabled ? consent : undefined;
          validated = undefined;
        }
      }
    />
  {/if}
  {#if draft.issue}<Alert tone="error">{draft.issue}</Alert>{/if}
  {#if setup.sourceIssue}<Alert tone="error">{setup.sourceIssue}</Alert>{/if}
  {#if setup.fleetIssue}<Alert tone="error">{setup.fleetIssue}</Alert>{/if}
  {#if setup.submitted && (!available || setup.invalidLimits || Object.values(setup.errors).some(Boolean))}
    <Alert tone="error">The setup is incomplete. Check the highlighted fields.</Alert>
  {:else if setup.mode !== "sources" && (!setup.place || !setup.selected)}
    <p class="text-sm/5 text-muted">Choose a project, worker and model to validate this setup.</p>
  {:else if setup.mode !== "sources" && (setup.questionIssue || setup.instructionIssue)}
    <p class="text-sm/5 text-muted">{setup.questionIssue || setup.instructionIssue}</p>
  {/if}
  {#if issue?.draft === draft && (!reviewing || !preview) && !setup.sourceIssue && !setup.cacheIssue}
    <Alert tone="error">{issue.message}</Alert>
  {/if}
  <div class="flex flex-wrap items-center justify-between gap-3">
    {#if preview}
      <Button variant="ghost" disabled={busy} onclick={validate}>Validate again</Button>
      <Button variant="primary" icon="check-circle" disabled={!available} onclick={() => (reviewing = true)}
        >Review setup</Button
      >
    {:else}
      <p class="min-w-0 flex-1 basis-52 text-sm/5 text-muted">You can review the settings before starting.</p>
      <Button
        class="@max-md:w-full"
        icon="check-circle"
        variant="primary"
        disabled={!approved || !!draft.issue || !!setup.sourceIssue}
        loading={busy && !starting}
        onclick={validate}>Validate setup</Button
      >
    {/if}
  </div>
  {#if preview}
    {@const config = preview.config}
    <Dialog title="Review before starting" bind:open={reviewing} stickyHeader size="lg" dismissible={!starting}>
      <div class="@container grid min-w-0 grid-cols-1 gap-4 text-base/6 wrap-anywhere sm:text-sm/6">
        <p class="font-medium whitespace-pre-wrap select-text">{config.question}</p>
        <Values
          items={[
            { name: "Method", value: setup.scenario ? "Scenario file" : setup.measured ? "Experiment" : "Web sources" },
            { name: "Project", value: setup.project?.name ?? "" },
            { name: "Worker", value: setup.worker?.name ?? "" },
            { name: "Workspace", value: setup.place?.workspace.rootPath ?? "" },
            {
              name: "Agent permissions",
              value: setup.scenario ? "" : permissionLabel(config.permissionMode ?? PermissionMode.ASK),
            },
            ...previewSettings(config, preview.revision),
          ].filter((item) => item.value)}
          class="text-sm/5"
        />
        {#if preview.summary}
          <p class="whitespace-pre-wrap select-text">{displayValidationSummary(preview)}</p>
        {/if}
        {#if config.assignments?.length}
          <AgentRoles {config} class="@lg:grid-cols-2" />
        {/if}
        {#if config.fleet}<FleetReview {setup} fleet={config.fleet} />{/if}
      </div>
      {#snippet footer()}
        {#if issue?.draft === draft}
          <Alert tone="error" class="mb-3">{issue.message}</Alert>
        {:else if !available}
          <Alert tone="error" class="mb-3">The setup is unavailable. Check the worker and settings.</Alert>
        {/if}
        <DialogActions>
          <Button disabled={starting} onclick={() => (reviewing = false)}>Edit setup</Button>
          <Button variant="primary" icon="play" disabled={!available} loading={starting} onclick={start}>
            {setup.scenario ? "Start scenario" : setup.measured ? "Start experiment" : "Start research"}
          </Button>
        </DialogActions>
      {/snippet}
    </Dialog>
  {/if}
</section>
