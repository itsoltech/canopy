<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { AgentTool, PermissionMode, type ui } from "@canopy/contracts";
  import { workerChoices } from "@canopy/domain/worker-choices";
  import type { ClassValue } from "svelte/elements";
  import { workerPresence } from "#lib/features/computers/computers.ts";
  import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { findTask } from "#lib/features/explore/catalog.ts";
  import { advisorPlacement } from "#lib/features/models/advisor.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { newThreadModel } from "#lib/features/models/new-thread-model.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useAddProject } from "#lib/features/projects/add/add-project.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { effectiveDefaults } from "#lib/features/settings/thread-defaults.ts";
  import { permissionLabel } from "#lib/features/threads/labels.ts";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { chooseSetupWorker } from "./setup-state.ts";
  import { matchesTaskConnector, type TaskConnector, taskConnectorGranted, taskToolReady } from "./task-access.ts";
  import {
    agentStep,
    connectorName,
    connectorStep,
    taskModels,
    toolStep,
    workerSettings,
    type TaskStep,
    type TaskTool,
  } from "./task-setup.ts";
  import TaskDraftAction from "./TaskDraftAction.svelte";

  let {
    message,
    projectRequired,
    connector,
    browser = false,
    desktop = false,
    onopened,
    class: className,
  }: {
    message: string;
    projectRequired: boolean;
    connector?: TaskConnector | undefined;
    browser?: boolean | undefined;
    desktop?: boolean | undefined;
    onopened?: () => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const capabilities = useGatewayCapabilities();
  const settings = useSettings();
  const catalog = useModelCatalog();
  const addProject = useAddProject();

  const taskId = $derived(
    page.url.pathname === "/explore" ? findTask(page.url.searchParams.get("task") ?? "")?.id : undefined,
  );

  const localDesktop = $derived(capabilities?.localDesktop ?? false);
  const live = $derived(overview.connection === "live" && settings.loaded);
  const threads = $derived(settings.moduleEnabled("threads"));

  // Read only denies automation and any connector call the service hasn't marked as a read.
  const mode = $derived(browser || desktop || connector ? PermissionMode.ASK : PermissionMode.READ_ONLY);
  const tool = $derived<TaskTool | undefined>(browser ? AgentTool.BROWSER : desktop ? AgentTool.DESKTOP : undefined);

  // Connector metadata and grants are local to the gateway. Never apply them to a linked workspace,
  // even when a shared project groups both computers under one name.
  const linked = $derived(Boolean(taskId && !connector && capabilities?.linkedComputers));
  const allWorkers = $derived(overview.workers.filter((item) => !item.revokedAt && (!item.nodeId || linked)));
  const onlineWorkers = $derived(allWorkers.filter((item) => item.online));
  const connectorsAvailable = $derived(capabilities?.supportsMethod("ListConnectors") !== false);
  const access = useConnectorAccounts(() => (connector && live && threads && connectorsAvailable ? "all" : undefined));

  const projects = $derived(
    overview.projectChoices.filter(
      (item) =>
        !item.archivedAt &&
        (!item.nodeId || linked) &&
        (item.kind === "scratch" ? !projectRequired : item.kind === "project" && (projectRequired || !!connector)),
    ),
  );

  const requested = $derived(projectRequired || connector ? page.url.searchParams.get("project") : null);

  const project = $derived.by(() => {
    if (requested)
      return projects.find((item) => (linked ? item.projectIds.includes(requested) : item.id === requested));

    if (projectRequired) return projects.length === 1 ? projects[0] : undefined;

    return projects.find((item) => item.kind === "scratch");
  });

  function pickProject(id: string) {
    const url = new URL(page.url.href);

    if (projects.some((item) => item.id === id && item.kind === "project")) url.searchParams.set("project", id);
    else url.searchParams.delete("project");
    void goto(url, { replace: true, reset: false, state: page.state });
  }

  const granted = $derived(
    connector && !access.loading && !access.error
      ? projects.filter((item) =>
          access.accounts.some(
            (account) => matchesTaskConnector(connector, account.connectorType) && taskConnectorGranted(account, item),
          ),
        )
      : [],
  );

  const chooseProject = $derived(Boolean(projectRequired || connector) && projects.length > 0);

  const projectOptions = $derived(
    projects.map((item) => ({
      value: item.id,
      label: item.kind === "scratch" ? "No project" : item.name,
      description: connector && granted.includes(item) ? `${connectorName(connector)} access` : undefined,
    })),
  );

  function workspaceFor(worker: ui.Worker) {
    return project?.workspaces.find(
      (item) => item.workerId === worker.id && (!connector || (item.homeProjectId || item.projectId) === project?.id),
    );
  }

  const workers = $derived(project?.kind === "project" ? allWorkers.filter((item) => workspaceFor(item)) : allWorkers);

  const workerOptions = $derived(
    workerChoices(workers, (item) => ({
      ...workerPresence(item, overview.computer(item.nodeId)),
      computer: overview.machine(item.nodeId) || item.hostname || "This computer",
    })).map(({ worker, duplicate, computer, online, status }) => ({
      value: worker.id,
      label: duplicate ? `${worker.name} on ${computer}` : worker.name,
      description: !duplicate && taskId === "other-computer" && computer !== worker.name ? computer : undefined,
      online,
      status,
    })),
  );

  let picked = $state<{ projectId: string; workerId: string }>();

  function pickWorker(workerId: string) {
    if (!project) return;
    picked = { projectId: project.id, workerId };
    devicePreferences.setView({ onboardingWorkerId: workerId });
  }

  const worker = $derived.by(() => {
    if (picked && picked.projectId === project?.id) return workers.find((item) => item.id === picked?.workerId);

    if (workers.length < 2) return workers[0];

    const ready = workers.filter(
      (item) =>
        item.online &&
        workspaceFor(item) &&
        (!tool || taskToolReady(item, tool)) &&
        taskModels(item, catalog.of(item.id), mode).length,
    );

    return chooseSetupWorker(
      ready.length ? ready : workers,
      devicePreferences.view.onboardingWorkerId,
      catalog,
      localDesktop,
    );
  });

  const workspace = $derived(worker && workspaceFor(worker));
  const workerCatalog = $derived(worker && catalog.of(worker.id));
  const chooseWorker = $derived(Boolean(project && (workers.length > 1 || (!worker && workers.length))));

  const defaults = $derived(
    effectiveDefaults(
      settings.threadDefaults,
      project ? settings.projectDefaults(project.id) : undefined,
      advisorPlacement(project, workspace),
    ),
  );

  const model = $derived(
    worker && newThreadModel(taskModels(worker, workerCatalog, mode), defaults, overview.agentChoiceThreads).option,
  );

  function addDirectory(target?: ui.Project) {
    const preferred = chooseSetupWorker(
      onlineWorkers,
      devicePreferences.view.onboardingWorkerId,
      catalog,
      localDesktop,
    );

    if (!target && !projects.length && requested) pickProject("");
    addProject?.show({ ...(target && { project: target }), ...(preferred && { workerId: preferred.id }) });
  }

  const step = $derived.by((): TaskStep | undefined => {
    if (overview.connection === "unavailable" || capabilities?.state === "unavailable") {
      return {
        text: "Canopy could not connect to the gateway. Check the connection, then retry.",
        action: { label: "Retry", run: () => location.reload() },
      };
    }

    if (overview.connection === "reconnecting" && overview.resyncs) return { text: "Reconnecting to the gateway…" };

    if (!live) return { text: "Checking setup…" };

    if (!threads)
      return {
        text: "Threads is off. Turn it on to try this task.",
        action: { label: "Open settings", href: "/settings/general#topic-modules" },
      };

    const first = allWorkers[0];

    if (!first)
      return localDesktop
        ? {
            text: "Waiting for the local worker…",
            action: { label: "Open worker settings", href: "/settings/workers" },
          }
        : {
            text: "A worker runs agents on a computer you choose.",
            action: { label: "Add worker", href: "/settings/workers?add=1" },
          };

    if (
      ((projectRequired && !projects.length) || (project?.kind === "project" && !workers.length)) &&
      !onlineWorkers.length
    )
      return workerSettings(first, "Start a worker before adding a directory.");

    if (projectRequired && !projects.length)
      return {
        text: "Add the directory you want the agent to read.",
        action: { label: "Add project", run: () => addDirectory() },
      };

    if (!project && chooseProject)
      return {
        text: requested
          ? "This project is unavailable. Choose another project."
          : "The agent can read files in the project you choose.",
      };

    if (project?.kind === "project" && !workers.length)
      return {
        text: "Add a workspace to give the agent a directory to read.",
        action: { label: "Add workspace", run: () => addDirectory(project) },
      };

    if (!worker) return { text: "This worker is unavailable. Choose another worker." };

    if (!worker.online) {
      const { reason } = workerPresence(worker, overview.computer(worker.nodeId));
      const status = reason ?? `“${worker.name}” is offline.`;

      return workers.some((candidate) => candidate.online)
        ? { text: `${status} Choose another worker.` }
        : workerSettings(worker, reason ?? `${status} Start it to try this task.`);
    }

    if (!project || !workspace)
      return workerSettings(worker, `“${worker.name}” needs a directory for threads outside projects.`);

    if (catalog.refreshing.has(worker.id)) return { text: "Checking models…" };

    if (!model) return agentStep(worker, workerCatalog, mode);

    if (capabilities?.negotiated && !capabilities.clientPreferencesScope)
      return {
        text: "Canopy could not load your drafts.",
        action: { label: "Retry", run: () => void capabilities.reload(true) },
      };

    if (tool && !taskToolReady(worker, tool)) return toolStep(worker, tool);

    if (connector && !connectorsAvailable) return { text: "Update Canopy on your gateway to use connectors." };

    if (connector) return connectorStep(connector, access, project, taskId, granted);

    return undefined;
  });
</script>

<div class={["@container grid min-w-0 gap-3", className]}>
  {#if threads && allWorkers.length && (chooseProject || chooseWorker)}
    <div class="grid min-w-0 items-start gap-3 @md:grid-cols-2">
      {#if chooseProject}
        <Field label={projectRequired ? "Choose a project" : "Project"} class="min-w-0">
          <div class="flex min-w-0 items-center gap-1">
            <Select
              data-guide={!project ? "draft-project" : undefined}
              class="flex-1"
              name="Project"
              value={project?.id}
              options={projectOptions}
              onchange={pickProject}
            />
            {#if addProject && projectRequired}
              <IconButton
                icon="plus"
                label="Add project"
                disabled={!live || !onlineWorkers.length}
                onclick={() => addDirectory()}
              />
            {/if}
          </div>
        </Field>
      {/if}
      {#if chooseWorker}
        <Field label="Computer" class="min-w-0">
          <Select
            data-guide={!worker ? "draft-worker" : undefined}
            name="Computer"
            value={worker?.id}
            options={workerOptions}
            onchange={pickWorker}
          />
        </Field>
      {/if}
    </div>
  {/if}
  <TaskDraftAction {message} {workspace} {model} {mode} {step} {onopened}>
    {#if !chooseWorker && worker}
      The agent runs on “{worker.name}”.
    {/if}
    {#if chooseProject}
      This draft uses {permissionLabel(mode)} permissions.
    {:else}
      This draft uses “{permissionLabel(mode)}” in No project.
    {/if}
    {#if !chooseWorker && taskId === "other-computer"}
      <TextLink href="/settings/workers?add=1">Add another worker</TextLink>
    {/if}
  </TaskDraftAction>
</div>
