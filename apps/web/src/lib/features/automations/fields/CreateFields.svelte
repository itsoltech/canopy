<script lang="ts">
  import { Provider, type ui } from "@canopy/contracts";
  import type { Action, Trigger } from "@canopy/domain/automations";
  import type { ClassValue } from "svelte/elements";
  import { modelOption, modelOptions, type ModelOption } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import ModelPicker from "#lib/features/models/ModelPicker.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { isPermissionModeAvailable, permissionLabel } from "#lib/features/threads/labels.ts";
  import {
    instanceLabel,
    instanceOf,
    profileIdValue,
    providerKeyOf,
    providerName,
  } from "#lib/features/threads/providers.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import ChoiceField from "./ChoiceField.svelte";
  import TemplateField from "./TemplateField.svelte";

  type Create = Extract<Action, { kind: "create" }>;

  let {
    step,
    trigger,
    onchange,
    class: className,
  }: {
    step: Create;
    trigger: Trigger;
    onchange: (next: Create) => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const catalog = useModelCatalog();
  const modelId = $props.id();
  const projects = $derived(overview.ownProjects.filter((project) => !project.archivedAt));
  const project = $derived(projects.find((project) => project.id === step.projectId));

  function placements(project: ui.Project | undefined) {
    return (project?.workspaces ?? []).flatMap((workspace) => {
      const worker = overview.ownWorkers.find((w) => w.id === workspace.workerId && !w.revokedAt);

      return worker ? [{ worker, workspace }] : [];
    });
  }

  const workspaces = $derived(placements(project));
  const worker = $derived(workspaces.find((item) => item.workspace.id === step.workspaceId)?.worker);
  const models = $derived(worker && catalog.of(worker.id));

  const options = $derived(
    modelOptions({
      worker,
      catalog: models,
      threads: [...overview.threads.values()],
      includeInstance: (instance) => isPermissionModeAvailable("ASK", undefined, instance.harness),
    }),
  );

  const current = $derived.by(() => {
    const provider = providerKeyOf(step.provider);

    if (!provider) return undefined;
    const profileId = profileIdValue(step.providerProfileId);
    const instance = instanceOf(worker, provider, profileId);

    return modelOption(
      provider,
      profileId,
      instance ? instanceLabel(instance) : profileId,
      step.model,
      models,
      "custom",
      instance,
    );
  });

  const available = $derived(
    current && options.some((item) => item.provider === current.provider && item.profileId === current.profileId),
  );

  const listed = $derived(
    current && available && !options.some((item) => item.key === current.key) ? [...options, current] : options,
  );

  const modelLabel = $derived(
    current
      ? [current.name, providerName(current.provider), current.profileName].filter(Boolean).join(" · ")
      : "Choose a model",
  );

  function place(project: ui.Project | undefined, workspaceId?: string) {
    const choices = placements(project);

    const choice = workspaceId
      ? choices.find((item) => item.workspace.id === workspaceId)
      : choices.length === 1
        ? choices[0]
        : undefined;

    const instance = current && instanceOf(choice?.worker, current.provider, current.profileId);
    const keep = instance?.enabled && instance.available;
    onchange({
      ...step,
      projectId: project?.id ?? "",
      workspaceId: choice?.workspace.id ?? "",
      worktree: step.worktree && project?.kind !== "scratch" && Boolean(choice?.worker.worktrees),
      provider: keep ? step.provider : Provider.UNSPECIFIED,
      providerProfileId: keep ? step.providerProfileId : "",
      model: keep ? step.model : "",
    });
  }

  function selectModel(option: ModelOption) {
    onchange({
      ...step,
      provider: Provider[option.provider],
      providerProfileId: option.profileId,
      model: option.model,
    });
  }
</script>

<div class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  <ChoiceField
    data-guide={!project ? "workflow-create" : undefined}
    label="Project"
    options={projects.map((p) => ({ value: p.id, label: p.name, tooltip: p.name }))}
    placeholder={projects.length ? "Choose a project" : "No local projects"}
    value={step.projectId}
    onchange={(id) => place(projects.find((p) => p.id === id))}
  />
  {#if trigger.kind === "issue" || trigger.kind === "pull"}
    <p class="text-sm/5 text-pretty text-muted">
      {#if project && project.id === trigger.projectId}
        {trigger.kind === "issue"
          ? "Canopy automatically links the new thread to the issue."
          : "Canopy automatically links the new thread to the pull request."}
      {:else}
        {trigger.kind === "issue"
          ? "Choose the same project as the trigger to link the new thread to the issue automatically."
          : "Choose the same project as the trigger to link the new thread to the pull request automatically."}
      {/if}
    </p>
  {/if}
  <ChoiceField
    label="Workspace"
    options={workspaces.map(({ worker, workspace }) => ({
      value: workspace.id,
      label: worker.name,
      tooltip: [worker.name, workspace.rootPath].filter(Boolean).join(" · "),
      description: workspace.rootPath || workspace.label,
      online: worker.online,
      status: worker.online ? "Online" : "Offline",
    }))}
    placeholder={!project ? "Choose a project first" : workspaces.length ? "Choose a workspace" : "No local workspaces"}
    value={step.workspaceId}
    onchange={(id) => place(project, id)}
  />
  {#if project && project.kind !== "scratch" && (worker?.worktrees || step.worktree)}
    <Checkbox
      name="worktree"
      label="Create a worktree for each run"
      bind:checked={() => step.worktree, (worktree) => onchange({ ...step, worktree })}
    />
  {/if}
  <div
    data-guide={!projects.length ? "workflow-no-project" : project && !options.length ? "workflow-no-model" : undefined}
    class="grid min-w-0 gap-1.5"
  >
    <label for={modelId} class="text-base/6 font-medium sm:text-sm/6">Agent and model</label>
    <ModelPicker
      options={listed}
      value={current?.key}
      catalog={models}
      notice={worker && catalog.errors.get(worker.id)}
      refreshing={!!worker && catalog.refreshing.has(worker.id)}
      onrefresh={worker ? (target) => worker && void catalog.refresh(worker.id, target) : undefined}
      onselect={selectModel}
    >
      {#snippet trigger(props)}
        <PickerTrigger
          {...props}
          data-guide={!current || !available ? "workflow-model" : undefined}
          id={modelId}
          text={modelLabel}
          title={modelLabel}
          disabled={!options.length}
          icon="chevron-up-down"
        />
      {/snippet}
    </ModelPicker>
    <p class="text-sm/5 text-pretty text-muted" aria-live="polite">
      {#if worker && !worker.online}
        This worker is offline. Start it or choose another workspace.
      {:else if worker && !options.length}
        No agents are available. Check this worker’s providers.
      {:else if worker && current && !available}
        This agent is unavailable. Choose another model.
      {:else}
        New threads use “{permissionLabel("ASK")}” permissions.
      {/if}
    </p>
  </div>
  <TemplateField title value={step.title} {trigger} onchange={(title) => onchange({ ...step, title })} />
  <TemplateField value={step.prompt} {trigger} onchange={(prompt) => onchange({ ...step, prompt })} />
</div>
