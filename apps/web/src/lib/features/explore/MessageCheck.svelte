<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { PermissionMode, Provider, ui } from "@canopy/contracts";
  import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
  import { listConnectors } from "#lib/features/connectors/api.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { taskModels } from "#lib/features/onboarding/task-setup.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { listSchedules } from "#lib/features/schedules/api.ts";
  import ScheduleDialog from "#lib/features/schedules/ScheduleDialog.svelte";
  import type { SchedulePlan, PlanTiming } from "#lib/features/schedules/schedule-plan.ts";
  import { describeWhen } from "#lib/features/schedules/schedules.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { formatDateTime } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { timingLabel } from "./message-timing.ts";
  import {
    checkAccessHref,
    checkGoal,
    checkPrompt,
    checkQuestion,
    connectionSummary,
    messageSources,
    missingAccounts,
    rememberCheckRequest,
    singleChannel,
    sources,
  } from "./message-check.ts";

  let {
    project,
    source,
    timing,
    request,
  }: {
    project?: string | undefined;
    source: string;
    timing: PlanTiming;
    request: string;
  } = $props();

  const gateway = useGatewayCapabilities();
  const overview = useOverview();
  const settings = useSettings();
  const catalog = useModelCatalog();
  const live = $derived(overview.connection === "live" && settings.loaded && !!gateway?.clientPreferencesScope);

  const supported = $derived(
    gateway?.supportsMethod("ListConnectors") &&
      gateway.supportsMethod("CreateSchedule") &&
      gateway.supportsMethod("PreviewSchedule"),
  );

  const access = useConnectorAccounts(() =>
    live && supported && settings.moduleEnabled("threads") ? "all" : undefined,
  );

  const projects = $derived(
    overview.ownProjects.filter((p) => !p.archivedAt && ["scratch", "project"].includes(p.kind)),
  );

  const label = (p: ui.Project) => (p.kind === "scratch" ? "No project" : p.name);
  const projectOptions = $derived(projects.map((p) => ({ value: p.id, label: label(p) })));
  let choice = $state("");
  const selection = $derived(choice || source);
  const details = $derived(messageSources.find((item) => item.value === selection));
  const goal = $derived(checkGoal(request));
  const topic = $derived(selection === "slack" ? singleChannel(request) : undefined);
  const prompt = $derived(details ? checkPrompt(details.where, request) : "");
  const returnId = $derived(request === checkQuestion(timing) ? undefined : crypto.randomUUID());
  let picked = $state("");

  const selected = $derived.by(() => {
    const id = picked || project;

    if (id) return projects.find((p) => p.id === id);
    const allowed = projects.filter((p) => !missingAccounts(selection, p, access.accounts).length);

    if (allowed.length === 1) return allowed[0];

    return projects.find((p) => p.kind === "scratch");
  });

  const missing = $derived(selected ? missingAccounts(selection, selected, access.accounts) : []);

  const agents = $derived.by(() => {
    if (!selected || !selection || missing.length) return [];

    return selected.workspaces.flatMap((ws) => {
      const worker = overview.ownWorkers.find((w) => w.id === ws.workerId && w.online && !w.revokedAt);

      if (!worker || (ws.homeProjectId || ws.projectId) !== selected?.id) return [];

      return taskModels(worker, catalog.of(worker.id), PermissionMode.ASK).map((model) => ({
        worker,
        model,
        workspace: ws,
        value: JSON.stringify([ws.id, model.key]),
        label: model.name,
        description: `${worker.name} · ${model.profileName}`,
      }));
    });
  });

  let agentKey = $state("");
  const agent = $derived(agentKey ? agents.find((a) => a.value === agentKey) : agents[0]);
  let plan = $state.raw<SchedulePlan>();
  let open = $state(false);
  let saved = $state.raw<ui.Schedule>();
  let checking = $state(false);

  async function review() {
    const scope = gateway?.clientPreferencesScope;
    const target = selected;
    const run = agent;
    const channel = selection;
    const when = timing;
    const message = prompt;

    if (checking || !scope || !target || !run || !details || !message) return;

    const current = () =>
      live &&
      scope === gateway?.clientPreferencesScope &&
      channel === selection &&
      prompt === message &&
      timing.frequency === when.frequency &&
      timing.weekday === when.weekday &&
      timing.time === when.time &&
      target.id === selected?.id &&
      run.value === agent?.value;

    checking = true;
    const schedules = await listSchedules({ projectId: target.id }).catch(() => undefined);
    checking = false;

    if (!current()) return;
    const duplicate = schedules?.some((s) => s.status === "active" && s.prompt.trim() === prompt);
    saved = undefined;
    plan = {
      timing: when,
      name: goal === "summary" ? details.summary : goal === "reply" ? "Messages awaiting a reply" : details.name,
      prompt: message,
      newThread: create(ui.NewThreadScheduleSchema, {
        projectId: target.id,
        placement: "specific",
        workspaceId: run.workspace.id,
        provider: Provider[run.model.provider],
        model: run.model.model,
        providerProfileId: run.model.profileId,
        permissionMode: PermissionMode.ASK,
      }),
      description: [
        duplicate ? "An active task already uses this message." : "",
        !schedules ? "Canopy couldn’t check for duplicate tasks." : "",
        `Each run opens a new thread in ${label(target)} on “${run.worker.name}” with ${run.model.name} and Ask first permissions.`,
        "You can pause it in Scheduled tasks.",
      ]
        .filter(Boolean)
        .join(" "),
      async check() {
        const accounts = await listConnectors().catch(() => undefined);

        if (!accounts) return "Canopy couldn’t check access. Check the connection and try again.";

        if (!current() || missingAccounts(channel, target, accounts.accounts).length)
          return "The project, agent or account access changed. Cancel and review your choices.";
      },
    };
    open = true;
  }
</script>

<section class="grid min-w-0 gap-4" aria-label="Message check">
  {#if saved && plan?.prompt === prompt && plan.timing.frequency === timing.frequency && plan.timing.weekday === timing.weekday && plan.timing.time === timing.time}
    <div role="status" class="grid gap-1">
      <h2 class="font-medium">Scheduled {saved.configuredName || "message check"}</h2>
      <p>
        {describeWhen(saved)}{#if saved.maxRuns}
          {" for "}{saved.maxRuns} {saved.maxRuns === 1 ? "run" : "runs"}{:else if saved.until}
          {" until "}{formatDateTime(saved.until)}{:else if saved.kind === "recurring"}
          {" with no end date"}{/if}. Each result opens in a new thread.
      </p>
      <p>To pause or edit the task, <TextLink href="/settings/schedules">open Scheduled tasks</TextLink>.</p>
    </div>
  {:else if !live}
    <p role="status">Waiting for a connection to Canopy…</p>
  {:else if !settings.moduleEnabled("threads")}
    <p>To schedule a check, turn on Threads in <TextLink href="/settings/general#topic-modules">Settings</TextLink>.</p>
  {:else if !supported}
    <p>Update your gateway to check account access and schedule tasks.</p>
  {:else}
    {#if goal === "reply"}
      <div class="grid gap-1">
        <h2 class="font-medium text-muted">Sample result</h2>
        <p>Lee is waiting for you to approve the cover by Friday. Sam needs a delivery date.</p>
      </div>
    {/if}
    <div class="grid gap-2">
      <h2 class="text-base/6 font-medium">Where should the agent look?</h2>
      <SegmentedChoice
        label="Message sources"
        options={messageSources}
        bind:value={
          () => selection,
          (value) => {
            choice = value;
            agentKey = "";
          }
        }
      />
    </div>
    {#if access.loading}
      <p role="status">Checking accounts…</p>
    {:else if access.error}
      <div>{access.error} <Button size="sm" onclick={() => void access.reload()}>Retry</Button></div>
    {:else if !projects.length}
      <p><TextLink href="/setup">Set up an agent</TextLink> to run the check.</p>
    {:else if sources(selection).length}
      <div class="grid min-w-0 gap-3 @md:grid-cols-2">
        <Field label="Project" class="min-w-0">
          <Select
            options={projectOptions}
            value={selected?.id}
            placeholder="Choose a project"
            onchange={(value) => {
              picked = value;
              agentKey = "";
            }}
          />
        </Field>
        {#if agents.length}
          <Field label="Agent" class="min-w-0">
            <Select
              value={agent?.value}
              options={agents}
              placeholder="Choose an agent"
              onchange={(value) => (agentKey = value)}
            />
          </Field>
        {/if}
      </div>
      {#if !selected}
        <p>Choose a project on this computer to check account access.</p>
      {:else if missing.length}
        {@const target = selected}
        <div class="grid gap-2" role="status">
          <p>Allow access for {label(target)} before scheduling this check.</p>
          {#each missing as type (type)}
            <div>
              <TextLink
                href={checkAccessHref(type, target, selection, timing, returnId)}
                onclick={(event) => {
                  if (returnId && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey)
                    rememberCheckRequest(request);
                }}>{type === "mail" ? "Set up email access" : "Set up Slack User access"}</TextLink
              >
            </div>
          {/each}
        </div>
      {:else if !agents.length}
        <p>
          This project needs an online agent with Ask first permissions. <TextLink href="/setup">Check setup</TextLink>
        </p>
      {:else if agent}
        <p>
          {timingLabel(timing)} for 5 runs.
          {#if goal === "summary"}The agent summarizes {topic ?? "your messages"}.
          {:else if goal === "urgent"}The agent checks{topic ? ` ${topic}` : ""} for urgent messages.
          {:else if goal === "reply"}The agent lists messages that need your reply.
          {:else}The agent reviews your messages.{/if}
        </p>
        <div><Button variant="primary" loading={checking} onclick={review}>Review schedule</Button></div>
      {/if}
    {:else}
      <p role="status">{connectionSummary(access.accounts)}</p>
    {/if}
  {/if}
</section>

{#if plan}
  <ScheduleDialog bind:open {plan} oncreated={(schedule) => (saved = schedule)} />
{/if}
