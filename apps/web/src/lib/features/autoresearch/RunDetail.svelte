<script lang="ts">
  import { needsYou } from "@canopy/domain/thread-activity";
  import type { ResearchRun } from "@canopy/domain/autoresearch";
  import { onDestroy } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import { providerLabel } from "#lib/features/threads/labels.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { instanceLabel, instanceOf, providerKeyOf } from "#lib/features/threads/providers.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { clipped } from "#lib/shared/ui/clipped.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MoreButton from "#lib/shared/ui/MoreButton.svelte";
  import ProgressBar from "#lib/shared/ui/ProgressBar.svelte";
  import StatusBadge from "#lib/shared/ui/StatusBadge.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { cloneHref, rejection, type Control, type ResearchApi } from "./api.ts";
  import { exportReport } from "./export.ts";
  import AgentActivity from "./AgentActivity.svelte";
  import DeleteRun from "./DeleteRun.svelte";
  import HypothesisQueue from "./HypothesisQueue.svelte";
  import RunReference from "./RunReference.svelte";
  import RunUsage from "./RunUsage.svelte";
  import { researchActivity, roundLabel, runSettings, stopLabel } from "@canopy/ui/autoresearch";
  import TrialList from "./TrialList.svelte";
  import Values from "./Values.svelte";

  let { api, run, class: className }: { api: ResearchApi; run: ResearchRun; class?: ClassValue } = $props();

  const overview = useOverview();
  const config = $derived(run.config);
  const original = $derived(config.fromRunId && api.source(config.fromRunId));
  const measured = $derived(config.mode === "measure");
  const project = $derived(overview.project(config.projectId));
  const workspace = $derived(project?.workspaces.find((item) => item.id === config.workspaceId));
  const worker = $derived(workspace && overview.worker(workspace.workerId));

  const model = $derived.by(() => {
    const key = providerKeyOf(config.provider);
    const instance = key && instanceOf(worker, key, config.profileId);

    return [
      providerLabel(config.provider),
      config.model || "Default model",
      instance ? instanceLabel(instance) : config.profileId,
    ]
      .filter(Boolean)
      .join(" · ");
  });

  const settings = $derived(runSettings(run, project?.name ?? "", model, formatLocalDateTime(new Date(run.createdAt))));

  const runError = $derived(
    /\bjson\b|[{}]/i.test(run.error)
      ? config.scenarioPath
        ? "The scenario failed. Check the run on the worker."
        : "The run failed. Check the research thread before starting another run."
      : run.error,
  );

  const running = $derived(run.status === "running");
  const paused = $derived(run.status === "paused");

  const activity = $derived(researchActivity(run));

  const phase = $derived(
    (!activity.active && !config.scenarioPath && run.infrastructure?.message) || activity.status + "…",
  );

  const thread = $derived(
    overview.threads.get(activity.agents.find((agent) => agent.role === activity.active)?.threadId ?? ""),
  );

  let expanded = $state(false);
  let shortened = $state(false);
  let confirming = $state(false);
  let busy = $state<Control>();
  let error = $state("");

  let exporting = $state<AbortController>();
  let exportError = $state("");

  onDestroy(() => exporting?.abort());

  async function download() {
    if (exporting) return;
    const controller = new AbortController();
    exporting = controller;
    exportError = "";

    try {
      await exportReport(run, settings, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted && !(cause instanceof DOMException && cause.name === "AbortError"))
        exportError = "Could not save the report. Check the connection and try again.";
    } finally {
      exporting = undefined;
    }
  }

  async function change(action: Control) {
    if (busy) return;
    busy = action;
    error = "";

    try {
      await api.change(action, run.id);
    } catch (cause) {
      error =
        (cause instanceof Error && rejection(cause)) ||
        "Could not confirm the change. Refresh the run before trying again.";
    } finally {
      confirming = false;
      busy = undefined;
    }
  }
</script>

<article class={["@container grid min-w-0 grid-cols-1 gap-5 text-base/6 wrap-anywhere sm:text-sm/6", className]}>
  <header class="grid min-w-0 grid-cols-1 gap-2">
    <div class="flex items-start justify-between gap-2">
      <div class="grid min-w-0 flex-1 grid-cols-1 gap-1">
        <h1
          class={[
            "text-lg/7 font-semibold text-pretty whitespace-pre-line select-text sm:text-xl/7",
            !expanded && "line-clamp-3",
          ]}
          {@attach clipped(({ clipped }) => (shortened = !!clipped))}
        >
          {config.question}
        </h1>
        {#if shortened || expanded}
          <MoreButton {expanded} onclick={() => (expanded = !expanded)}
            >{expanded ? "Show less" : "Show full question"}</MoreButton
          >
        {/if}
      </div>
      {#if run.trials.length || run.report}
        <div class="hidden @lg:block">
          <Button size="sm" icon="arrow-down-tray" loading={!!exporting} onclick={download}>Export report</Button>
        </div>
        <div class="pr-1.5 @lg:hidden">
          <IconButton label="Export report" icon="arrow-down-tray" loading={!!exporting} onclick={download} />
        </div>
      {/if}
    </div>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm/5 text-muted">
      <StatusBadge status={run.status} />
      <span class="flex items-center gap-1.5"
        ><Icon
          name={config.scenarioPath ? "document-text" : measured ? "flask" : "globe-alt"}
          size="sm"
        />{config.scenarioPath ? "Scenario file" : measured ? "Experiment" : "Web sources"}</span
      >
      <span class="tabular-nums"
        >{roundLabel(run)}{!config.scenarioPath && !config.rounds && (running || paused)
          ? " · No round limit"
          : ""}</span
      >
      {#if stopLabel(run)}<span>{stopLabel(run)}</span>{/if}
      <Disclosure class="min-w-0" summaryClass="text-sm/5 text-muted">
        {#snippet summary()}Run settings{/snippet}
        <Values items={settings} class="max-w-xl py-2 text-sm/5" />
      </Disclosure>
      <TextLink href={cloneHref(run.id)}>Clone setup</TextLink>
      {#if original}<RunReference source={original} label="Original run" />{/if}
      {#if run.threadId && !overview.threads.get(run.threadId)?.deletedAt}
        <TextLink href="/threads/{run.threadId}">Research thread</TextLink>
      {/if}
      {#if run.reviewThreadId && !overview.threads.get(run.reviewThreadId)?.deletedAt}
        <TextLink href="/threads/{run.reviewThreadId}">Reviewer thread</TextLink>
      {/if}
      {#if run.implementerThreadId && !overview.threads.get(run.implementerThreadId)?.deletedAt}
        <TextLink href="/threads/{run.implementerThreadId}">Implementer thread</TextLink>
      {/if}
      <DeleteRun {api} {run} disabled={!!busy || !!exporting} class="ml-auto" />
    </div>
    <RunUsage {run} />
    {#if run.scenarioSummary}
      <section class="grid min-w-0 grid-cols-1 gap-1">
        <h2 class="font-medium">Scenario summary</h2>
        <p class="whitespace-pre-wrap text-muted select-text">{run.scenarioSummary}</p>
      </section>
    {/if}
    {#if exporting}
      <div role="status" class="flex items-center gap-2 text-sm/5 text-muted">
        Preparing the report…
        <Button size="sm" onclick={() => exporting?.abort()}>Cancel export</Button>
      </div>
    {/if}
    {#if exportError}<Alert tone="error">{exportError}</Alert>{/if}
  </header>
  {#if running || paused}
    {#if config.rounds}<ProgressBar value={(run.round / config.rounds) * 100} label="Rounds completed" />{/if}
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div role="status" class="min-w-0 flex-1 basis-56">
        {#if running}
          {#if worker && !worker.online}
            Worker offline. Reconnect it to continue.
          {:else if thread && needsYou(thread)}
            {run.implementing
              ? "The implementer needs input. Open the implementer thread."
              : run.phase === "review"
                ? "The reviewer needs input. Open the reviewer thread."
                : "The agent needs input. Open the research thread."}
          {:else}
            {phase}
          {/if}
        {/if}

        {#if !config.scenarioPath}<p class="text-sm/5 text-muted">
            {running ? "Pausing lets the current step finish." : "The current step can finish while the run is paused."}
          </p>{/if}
      </div>
      <div class="flex flex-wrap gap-2">
        {#if running}
          <Button icon="pause" size="sm" disabled={!!busy} loading={busy === "pause"} onclick={() => change("pause")}
            >Pause run</Button
          >
        {:else}
          <Button
            variant="primary"
            icon="play"
            size="sm"
            disabled={!!busy}
            loading={busy === "resume"}
            onclick={() => change("resume")}>Resume run</Button
          >
        {/if}
        <Button icon="stop" size="sm" disabled={!!busy} variant="danger" onclick={() => (confirming = true)}
          >Stop run</Button
        >
      </div>
    </div>
  {/if}
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if runError}<Alert tone="error">{runError}</Alert>{/if}
  {#key run.id}
    {#if !config.scenarioPath}<AgentActivity {run} {activity} />{/if}
  {/key}
  <HypothesisQueue {run} {api} blocked={!!busy} />
  {#if run.trials.length || run.report || run.infrastructure || config.fleet || config.assignments?.length}
    <TrialList {run} {api} />
  {/if}
</article>

<Dialog title="Stop this run?" bind:open={confirming} dismissible={!busy}>
  <p>Canopy skips all remaining steps. The current step can still finish. You can’t resume a stopped run.</p>
  {#snippet footer()}
    <DialogActions>
      <Button data-autofocus disabled={!!busy} onclick={() => (confirming = false)}>Cancel</Button>
      <Button variant="danger" loading={busy === "stop"} onclick={() => change("stop")}>Stop run</Button>
    </DialogActions>
  {/snippet}
</Dialog>
