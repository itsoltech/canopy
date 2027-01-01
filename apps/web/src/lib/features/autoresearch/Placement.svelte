<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import ModelPicker from "#lib/features/models/ModelPicker.svelte";
  import { providerName } from "#lib/features/models/catalog.ts";
  import { projectHref } from "#lib/features/projects/project-list.ts";
  import RequestDialog from "#lib/features/workers/pools/RequestDialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import type { RunSetup } from "./setup.svelte.ts";

  let { setup, class: className }: { setup: RunSetup; class?: ClassValue } = $props();

  let requesting = $state(false);

  const worker = $derived(setup.worker);
  const model = $derived(setup.selected);

  const modelLabel = $derived(
    model
      ? [model.name, providerName(model.provider), model.profileName].filter(Boolean).join(" · ")
      : "Choose a model",
  );
</script>

<div class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  <div class="grid min-w-0 grid-cols-1 items-start gap-3 @md:grid-cols-2 @2xl:grid-cols-3">
    <Field label="Project" error={setup.errors.project} class="min-w-0">
      <Select
        name="project"
        options={setup.projects.map((p) => ({ value: p.id, label: p.name, tooltip: p.name }))}
        value={setup.projectId}
        placeholder="Choose a project"
        disabled={!!setup.branch || !setup.projects.length}
        onchange={(id) => setup.chooseProject(id)}
      />
    </Field>
    <Field
      label={setup.distributed ? "Primary worker and workspace" : "Worker and workspace"}
      error={setup.workerIssue || setup.accessIssue || setup.errors.worker}
      class={["min-w-0", !setup.project && "@max-md:hidden"]}
    >
      <Select
        name="worker"
        options={setup.places.map(({ worker, workspace }) => ({
          value: workspace.id,
          label: worker.name,
          online: worker.online,
          status: worker.online ? "Online" : "Offline",
          description: workspace.rootPath || workspace.label,
          tooltip: [worker.name, workspace.rootPath].filter(Boolean).join(" · "),
        }))}
        value={setup.workspaceId}
        placeholder={setup.project ? "Choose a worker" : "Choose a project first"}
        disabled={!setup.places.length}
        onchange={(id) => setup.chooseWorkspace(id)}
      />
    </Field>
    <Field
      label={setup.scenario
        ? "Planning agent and model"
        : setup.fleet.autoAgents
          ? "Researcher and model"
          : "Agent and model"}
      error={setup.modelIssue || setup.errors.model}
      class={["col-span-full min-w-0 @2xl:col-span-1", !setup.place && "@max-md:hidden"]}
    >
      <ModelPicker
        options={setup.options}
        value={model?.key}
        catalog={setup.models}
        notice={worker && setup.catalog.errors.get(worker.id)}
        refreshing={!!worker && setup.catalog.refreshing.has(worker.id)}
        onrefresh={worker ? (target) => worker && void setup.catalog.refresh(worker.id, target) : undefined}
        onselect={(option) => (setup.selected = option)}
      >
        {#snippet trigger(props)}
          <PickerTrigger
            {...props}
            text={modelLabel}
            title={modelLabel}
            disabled={!setup.options.length}
            icon="chevron-up-down"
          />
        {/snippet}
      </ModelPicker>
    </Field>
  </div>
  {#if !setup.projects.length}
    <p class="text-sm/5 text-muted">
      Add a Git workspace on this gateway in <TextLink href="/projects">Projects</TextLink>.
    </p>
  {:else if setup.project}
    <div class="flex flex-wrap items-start justify-between gap-2 text-sm/5 text-muted">
      <div class="min-w-0 flex-1 basis-52 wrap-anywhere">
        {#if !setup.places.length}
          Add a workspace on this gateway in <TextLink
            href={setup.scratch ? "/settings/workers" : projectHref(setup.project.id)}
            >{setup.scratch ? "Settings → Workers" : "Projects"}</TextLink
          >.
        {:else if setup.scratch}
          <p>Canopy uses a private directory on the worker.</p>
        {:else}
          {#if setup.place}
            <p class="select-text">
              {[setup.place.workspace.rootPath, setup.git.gitRefs?.currentBranch].filter(Boolean).join(" · ")}
            </p>
          {/if}
          {#if setup.scenario}
            <p>Choose an existing worker with the version 2 scenario runner installed.</p>
          {:else}
            <p>
              Canopy creates a Git worktree. {setup.distributed
                ? "Choose input files separately."
                : "Uncommitted changes stay out of the run."}
            </p>
          {/if}
        {/if}
      </div>
      {#if setup.onDemand}
        <Button size="sm" icon="bolt" onclick={() => (requesting = true)}>Request worker</Button>
      {/if}
    </div>
  {/if}
</div>

{#if requesting && setup.onDemand && setup.project}
  <RequestDialog
    project={setup.project}
    selected={setup.workspaceId}
    committedOnly
    onselect={(workspace) => setup.chooseWorkspace(workspace.id)}
    onexited={() => (requesting = false)}
  />
{/if}
