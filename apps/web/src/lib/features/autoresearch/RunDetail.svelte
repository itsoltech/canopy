<script lang="ts">
  import { needsYou } from "@canopy/domain/thread-activity";
  import type { ResearchRun } from "@canopy/domain/autoresearch";
  import { onDestroy, tick } from "svelte";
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
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MoreButton from "#lib/shared/ui/MoreButton.svelte";
  import StatusBadge from "#lib/shared/ui/StatusBadge.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { cloneHref, rejection, type Control, type ResearchApi } from "./api.ts";
  import { exportRun, type ExportFormat } from "./export.ts";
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

  const agents = $derived(
    activity.agents.filter((agent) => agent.threadId && !overview.threads.get(agent.threadId)?.deletedAt),
  );

  const waiting = $derived(
    agents.find((agent) => {
      const thread = overview.threads.get(agent.threadId);

      return thread && needsYou(thread);
    }),
  );

  const canExport = $derived(!!(run.trials.length || run.report));
  const tabs = ["Overview", "Hypotheses", "Setup"] as const;

  type Tab = (typeof tabs)[number];

  let tab = $state<Tab>("Overview");
  let article = $state<HTMLElement>();
  let expanded = $state(false);

  async function show(next: Tab) {
    if (tab !== next) expanded = false;
    tab = next;
    await tick();
    article?.scrollIntoView({ block: "start" });
  }

  let shortened = $state(false);
  let deleting = $state(false);
  let confirming = $state(false);
  let busy = $state<Control>();
  let error = $state("");

  let exporting = $state<{ format: ExportFormat; controller: AbortController }>();
  let exportError = $state("");

  const reportAction = $derived({
    disabled: !!exporting,
    loading: exporting?.format === "report",
    onclick: () => download("report"),
  });

  onDestroy(() => exporting?.controller.abort());

  async function download(format: ExportFormat) {
    if (exporting) return;
    const controller = new AbortController();
    exporting = { format, controller };
    exportError = "";

    try {
      await exportRun(run, settings, format, controller.signal);
    } catch {
      if (!controller.signal.aborted)
        exportError =
          format === "documents"
            ? "Could not save the ZIP file. Refresh the run and try again."
            : "Could not save the report. Check the connection and try again.";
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

<article
  bind:this={article}
  class={[
    "@container/run grid min-w-0 scroll-mt-5 grid-cols-1 gap-4 text-base/6 wrap-anywhere sm:text-sm/6",
    className,
  ]}
>
  <header class="grid min-w-0 grid-cols-1 gap-2">
    <div class="flex items-start gap-2 @lg:gap-4">
      <h1
        class={[
          "min-w-0 flex-1 text-lg/7 font-semibold text-pretty whitespace-pre-line select-text sm:text-xl/7",
          !expanded && (tab === "Setup" ? "line-clamp-6" : "line-clamp-2"),
        ]}
        {@attach clipped(({ clipped }) => (shortened = !!clipped))}
      >
        {config.question}
      </h1>
      <div class="flex shrink-0 items-center gap-1">
        {#if running || paused}
          {@const action = running ? "pause" : "resume"}
          {@const label = running ? "Pause" : "Resume"}
          {@const icon = running ? "pause" : "play"}
          <div class="hidden @xs:block">
            <Button
              {icon}
              variant={running ? "secondary" : "primary"}
              size="sm"
              disabled={!!busy}
              loading={busy === action}
              onclick={() => change(action)}>{label}</Button
            >
          </div>
          <div class="@xs:hidden">
            <IconButton {icon} {label} disabled={!!busy} loading={busy === action} onclick={() => change(action)} />
          </div>
        {:else if canExport}
          <div class="hidden @lg:block">
            <Button size="sm" icon="arrow-down-tray" {...reportAction}>Export report</Button>
          </div>
          <div class="@lg:hidden">
            <IconButton label="Export report" icon="arrow-down-tray" {...reportAction} />
          </div>
        {/if}
        <DropdownMenu label="Run actions" placement="bottom-end" sheet>
          {#snippet trigger(props)}<IconButton icon="ellipsis-horizontal" label="Run actions" {...props} />{/snippet}
          {#if (running || paused) && canExport}
            <MenuItem icon="arrow-down-tray" disabled={!!exporting} onselect={reportAction.onclick}
              >Export report</MenuItem
            >
          {/if}
          {#if config.mode === "sources" && !config.scenarioPath}
            <MenuItem icon="archive-box" disabled={!!exporting} onselect={() => download("documents")}
              >Export documents (ZIP)</MenuItem
            >
          {/if}
          <MenuItem icon="square-2-stack" href={cloneHref(run.id)}>Clone setup</MenuItem>
          {#if agents.length}
            <MenuSeparator />
            {#each agents as agent (agent.role)}
              <MenuItem icon="chat-bubble-left-right" href="/threads/{agent.threadId}"
                >Open {agent.role} thread</MenuItem
              >
            {/each}
          {/if}
          <MenuSeparator />
          {#if running || paused}
            <MenuItem icon="stop" danger disabled={!!busy} onselect={() => (confirming = true)}>Stop run</MenuItem>
          {:else}
            <MenuItem icon="trash" danger disabled={!!exporting} onselect={() => (deleting = true)}>Delete run</MenuItem
            >
          {/if}
        </DropdownMenu>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm/5 text-muted">
      <StatusBadge status={run.status} />
      <span class="flex items-center gap-1.5">
        <Icon name={config.scenarioPath ? "document-text" : measured ? "flask" : "globe-alt"} size="sm" />
        {config.scenarioPath ? "Scenario file" : measured ? "Experiment" : "Web sources"}
      </span>
      <span class="tabular-nums"
        >{roundLabel(run)}{!config.scenarioPath && !config.rounds && (running || paused)
          ? " · No round limit"
          : ""}</span
      >
      {#if stopLabel(run)}<span>{stopLabel(run)}</span>{/if}
      {#if shortened || expanded}
        <MoreButton {expanded} onclick={() => (expanded = !expanded)}
          >{expanded ? "Show less" : "Show full question"}</MoreButton
        >
      {/if}
    </div>
    {#if exporting}
      <div role="status" class="flex items-center gap-2 text-sm/5 text-muted">
        {exporting.format === "documents" ? "Preparing the ZIP file…" : "Preparing the report…"}
        <Button size="sm" onclick={() => exporting?.controller.abort()}>Cancel export</Button>
      </div>
    {/if}
    {#if exportError}<Alert tone="error">{exportError}</Alert>{/if}
  </header>

  <div
    role="group"
    aria-label="Run view"
    class="sticky top-0 z-20 -mt-2 flex h-11 gap-4 border-b border-divider bg-canvas text-sm/5 @sm:gap-6"
  >
    {#each tabs as item}
      <button
        type="button"
        class="flex cursor-pointer items-center gap-1.5 border-b-2 border-transparent py-2.5 font-medium text-muted focus-ring -outline-offset-2 hover:text-ink aria-pressed:border-ink aria-pressed:text-ink"
        aria-pressed={tab === item}
        onclick={() => show(item)}
      >
        {#if item !== "Overview"}<Icon
            name={item === "Setup" ? "cog-6-tooth" : "git-branch"}
            size="sm"
            class="hidden @sm:inline"
          />{/if}
        {item}
      </button>
    {/each}
  </div>
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if runError}<Alert tone="error">{runError}</Alert>{/if}
  {#if (running || paused) && waiting}
    <Alert tone="warning">
      The {waiting.role} needs your input.
      <TextLink href="/threads/{waiting.threadId}">Respond in thread</TextLink>
    </Alert>
  {:else if running && worker && !worker.online}
    <Alert tone="warning">Worker offline. Reconnect it to continue.</Alert>
  {/if}

  {#if tab === "Setup"}
    <section class="grid max-w-3xl min-w-0 grid-cols-1 gap-5">
      <div class="grid min-w-0 grid-cols-1 gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold">Run settings</h2>
          {#if original}<RunReference source={original} label="Original run" />{/if}
        </div>
        <Values items={settings} class="text-sm/5" />
      </div>
      <div class="grid grid-cols-1 gap-2 border-t border-divider pt-4">
        <h2 class="font-semibold">Usage</h2>
        <RunUsage {run} />
      </div>
    </section>
  {/if}
  {#if tab === "Overview"}
    {#if running || paused}
      <div role="status">
        {#if running && !waiting && (!worker || worker.online)}<p class="font-medium">{phase}</p>{/if}
        {#if !config.scenarioPath}<p class="text-sm/5 text-muted">
            {running ? "Pausing lets the current step finish." : "The current step can finish while the run is paused."}
          </p>{/if}
      </div>
    {/if}
    {#if run.scenarioSummary}
      <section class="grid max-w-3xl min-w-0 grid-cols-1 gap-1">
        <h2 class="font-medium">Scenario summary</h2>
        <p class="whitespace-pre-wrap text-muted select-text">{run.scenarioSummary}</p>
      </section>
    {/if}
  {/if}
  <TrialList {run} {api} {tab} explore={() => show("Hypotheses")} />
  {#if tab === "Overview" && !config.scenarioPath}
    <AgentActivity {run} {activity} />
  {/if}
  <div hidden={tab !== "Overview"} class="empty:hidden">
    <HypothesisQueue {run} {api} blocked={!!busy} />
  </div>
</article>

{#if deleting}
  <DeleteRun {api} {run} disabled={!!busy || !!exporting} close={() => (deleting = false)} />
{/if}

<Dialog title="Stop this run?" bind:open={confirming} dismissible={!busy}>
  <p>Canopy skips all remaining steps. The current step can still finish. You can’t resume a stopped run.</p>
  {#snippet footer()}
    <DialogActions>
      <Button data-autofocus disabled={!!busy} onclick={() => (confirming = false)}>Cancel</Button>
      <Button variant="danger" loading={busy === "stop"} onclick={() => change("stop")}>Stop run</Button>
    </DialogActions>
  {/snippet}
</Dialog>
