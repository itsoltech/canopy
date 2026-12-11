<script lang="ts">
  import { projectHref } from "#lib/features/projects/project-list.ts";
  import type { AdvisorConfig, ui } from "@canopy/contracts";
  import type { ProjectChoice } from "@canopy/domain/projects";
  import { advisorCopy } from "@canopy/ui/advisor";
  import AgentRolePicker from "#lib/features/agent-roles/AgentRolePicker.svelte";
  import type { NewThreadRole } from "#lib/features/agent-roles/new-thread-role.svelte.ts";
  import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
  import AdvisorPicker from "#lib/features/models/AdvisorPicker.svelte";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import type { NewThreadModelChoice } from "#lib/features/models/new-thread-model-choice.svelte.ts";
  import type { NewThreadPermissions } from "../new-thread-permissions.svelte.ts";
  import NewThreadPermissionPicker from "./NewThreadPermissionPicker.svelte";

  /** The agent of a new thread in its composer: role, model, effort, speed and advisor. */
  let {
    project,
    hasWorkspace,
    worker,
    workerId,
    role,
    choice,
    draft,
    advisorDefault,
    disabled,
    permissions: permissionState,
    modelOpen = $bindable(),
  }: {
    project: ProjectChoice;
    hasWorkspace: boolean;
    worker: ui.Worker | undefined;
    workerId: string;
    role: NewThreadRole;
    choice: NewThreadModelChoice;
    draft: WebComposerDraft;
    /** The advisor the defaults give the thread until one is chosen here. */
    advisorDefault: AdvisorConfig | undefined;
    disabled: boolean;
    permissions: NewThreadPermissions;
    modelOpen: boolean;
  } = $props();

  // The choice stays with the new-thread draft and goes with its content (`composerContent.advisor`).
  const pickAdvisor = (advisor: AdvisorConfig | undefined) => {
    if (!draft.locked) draft.choices = { ...draft.choices, advisor };
  };
</script>

<AgentRolePicker
  roles={role.roles}
  value={role.slug}
  options={choice.options}
  current={choice.selected}
  overridden={role.overridden}
  notice={role.problem?.text}
  manageHref={project.kind === "project" && !project.nodeId ? `${projectHref(project.id)}#roles` : undefined}
  loading={role.catalog.loading}
  error={role.catalog.error}
  onselect={(next) => role.select(next)}
  onreset={() => role.reset()}
  onchoosemodel={choice.selected && role.problem?.chooseModel ? () => (modelOpen = true) : undefined}
  class="max-w-40"
/>
{#if hasWorkspace && choice.selected}
  <ModelControls
    adaptive
    unified
    permissionMode={permissionState.mode}
    options={choice.options}
    bind:modelOpen
    bind:option={
      () => choice.selected,
      (next) => {
        choice.pick(next);
        role.changed();
      }
    }
    bind:effort={
      () => choice.effort,
      (next) => {
        draft.choices = { ...draft.choices, effort: next ?? "" };
        role.changed();
      }
    }
    bind:serviceTier={
      () => choice.serviceTier, (next) => (draft.choices = { ...draft.choices, serviceTier: next ?? "" })
    }
    showSpeed
    preferFavorites
    {workerId}
    class="flex-1 justify-end"
  >
    {#snippet permissions()}<NewThreadPermissionPicker permissions={permissionState} {disabled} compact />{/snippet}
    {#snippet after()}
      <AdvisorPicker
        variant="pill"
        adaptive
        options={choice.options}
        value={draft.choices.advisor}
        inherited={advisorDefault}
        inheritLabel={advisorCopy.inherit}
        {workerId}
        {worker}
        {disabled}
        onchange={pickAdvisor}
      />
    {/snippet}
  </ModelControls>
{/if}
