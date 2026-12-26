<script lang="ts">
  import type { Snippet } from "svelte";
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
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";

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
    modelOpen: boolean;
  } = $props();

  const settings = useSettings();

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
  class="max-w-[min(100%,10rem)]"
/>
{#if hasWorkspace && choice.selected}
  <ModelControls
    unified={settings.tipsEnabled}
    adaptive={!settings.tipsEnabled}
    advanced={settings.tipsEnabled ? advanced : undefined}
    after={settings.tipsEnabled ? undefined : advisor}
    {disabled}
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
  />
  {#snippet advisor()}
    <AdvisorPicker
      variant="pill"
      adaptive={!settings.tipsEnabled}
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
  {#snippet advanced(controls: Snippet)}
    <Popover label="Advanced options" placement="top-end" sheet class="w-[min(22rem,calc(100vw-1rem))]">
      {#snippet trigger(props)}
        <div class="flex max-w-[max(7rem,calc(100%-var(--composer-send-width)-0.5rem))] items-center">
          <PillButton {...props} {disabled} chevronClass="@max-[22rem]/composer:hidden">
            <span class="text-start @max-[22rem]/composer:text-xs/4">Advanced options</span>
          </PillButton>
        </div>
      {/snippet}
      <fieldset {disabled} class="min-w-0 divide-y divide-divider">
        {@render controls()}
        <div class="flex min-w-0 items-center justify-end gap-2 px-2.5 py-1.5">
          {#if (draft.choices.advisor ?? advisorDefault)?.model}
            <span class="mr-auto text-sm/5 font-medium text-ink">Advisor</span>
          {/if}
          {@render advisor()}
        </div>
      </fieldset>
    </Popover>
  {/snippet}
{/if}
