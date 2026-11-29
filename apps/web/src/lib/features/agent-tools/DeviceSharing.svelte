<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import {
    canEditDeviceSharing,
    deviceDescription,
    sharingChoices,
    type DeviceSharingChoice,
    type ToolWorker,
  } from "@canopy/domain/agent-tool-settings";
  import AccessAllSwitch from "#lib/features/access/AccessAllSwitch.svelte";
  import AccessPickerRow from "#lib/features/access/AccessPickerRow.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import { formatCount, formatDateTime } from "#lib/shared/format.ts";
  import type { AgentToolActions } from "./agent-tools.svelte.ts";

  let {
    entry,
    item,
    actions,
    busy,
  }: { entry: ToolWorker; item: ui.WorkerAgentTool; actions: AgentToolActions; busy: boolean } = $props();

  const overview = useOverview();
  const projectLabel = "Share with projects";
  const inventory = $derived(item.tool?.deviceInventory);
  const choices = $derived(sharingChoices(item, overview.ownProjects));
  const projectsById = $derived(new Map(overview.ownProjects.map((project) => [project.id, project])));
  const allProjects = $derived(choices.allProjects);

  const projectChoices = $derived([
    ...choices.projects.filter((choice) => choice.field === "noProject"),
    ...choices.projects.filter((choice) => choice.field === "projectIds"),
  ]);

  const selectedProjects = $derived(projectChoices.filter((choice) => choice.checked).map((choice) => choice.id));

  const selection = $derived(
    allProjects?.checked
      ? "All projects"
      : selectedProjects.length
        ? `${formatCount(selectedProjects.length)} selected`
        : "Choose projects",
  );

  const editable = $derived(canEditDeviceSharing(entry, item));

  const disabled = (choice: DeviceSharingChoice) =>
    busy ||
    overview.connection !== "live" ||
    (!choice.checked && (!entry.worker.online || !item.remoteDeviceSupported));

  function change(choice: DeviceSharingChoice, value: boolean) {
    if (value === choice.checked) return;
    void actions.shareDevice(entry.worker.id, item, choice, value, (signal) => overview.resync(signal, false));
  }
</script>

{#if inventory || editable}
  <Disclosure>
    {#snippet summary()}<span class="text-sm/5 font-medium"
        >{editable ? "Devices and sharing" : "Device inventory"}</span
      >{/snippet}
    <div class="grid min-w-0 gap-4 pt-3">
      <div class="grid min-w-0 gap-2">
        {#if editable}<p class="text-sm/5 font-medium text-ink">Device inventory</p>{/if}
        {#if inventory?.checkedAt}<p class="text-sm/5 text-muted">
            Last checked {formatDateTime(inventory.checkedAt)}
          </p>{/if}
        {#each inventory?.devices ?? [] as device ([device.platform, device.id].join("/"))}
          <div class="min-w-0 break-words">
            <p class="text-sm/5 text-ink">{device.name || device.id}</p>
            <p class="text-sm/5 text-muted">{deviceDescription(device)}</p>
          </div>
        {:else}
          <p class="text-sm/5 text-muted">
            {inventory?.checkedAt ? "No devices found." : "Inventory unavailable."} Use Check tools to refresh the list.
          </p>
        {/each}
        {#if inventory?.detail}
          <Disclosure>
            {#snippet summary()}<span class="text-sm/5 text-muted">Show inventory details</span>{/snippet}
            <p class="pt-2 text-sm/5 break-words text-muted">{inventory.detail}</p>
          </Disclosure>
        {/if}
      </div>
      {#if editable}
        {#if !item.enabled}<p class="text-sm/5 text-muted">
            Enable Agent Device on this worker to share its devices.
          </p>{/if}
        <AccessPickerRow
          label={projectLabel}
          description="Agents in these projects can use this worker’s emulators and simulators from other workers."
          summary={selection}
        >
          {#snippet control(labelProps)}
            <SearchPicker
              items={projectChoices}
              key={(choice) => choice.id}
              text={(choice) => choice.label}
              selectedKeys={selectedProjects}
              onselect={(choice) => change(choice, !choice.checked)}
              label={projectLabel}
              placement="bottom-end"
              searchLabel="Search projects"
              placeholder="Search projects…"
              disabled={(choice) => disabled(choice) || (choice.field === "projectIds" && !!allProjects?.checked)}
            >
              {#snippet trigger(props)}
                <PickerTrigger
                  {...props}
                  {...labelProps}
                  text={selection}
                  icon="chevron-up-down"
                  leadingIcon="folder"
                  class="w-full"
                />
              {/snippet}
              {#snippet header()}
                {#if allProjects}
                  {@const choice = allProjects}
                  <AccessAllSwitch
                    noun="projects"
                    checked={choice.checked}
                    disabled={disabled(choice)}
                    onchange={(value) => change(choice, value)}
                  />
                {/if}
              {/snippet}
              {#snippet option(choice, { selected })}
                {@const project = projectsById.get(choice.id)}
                <PickerRow title={choice.label} {selected}>
                  {#snippet leading()}
                    {#if project || choice.field === "noProject"}
                      <ProjectMark
                        name={choice.label}
                        kind={choice.field === "noProject" ? "scratch" : project?.kind}
                        color={project?.color}
                        imageBase64={project?.imageBase64}
                      />
                    {:else}
                      <span class="grid size-4.5 place-items-center"><Icon name="folder" /></span>
                    {/if}
                  {/snippet}
                </PickerRow>
              {/snippet}
              {#snippet empty(query)}No projects match “{query}”.{/snippet}
            </SearchPicker>
          {/snippet}
        </AccessPickerRow>
        {#if choices.physical.length}
          <fieldset class="grid min-w-0 gap-2">
            <legend class="mb-1 text-sm/5 font-medium text-ink">Share physical devices</legend>
            <p class="text-sm/5 text-muted">Choose the physical devices these projects can use.</p>
            {#each choices.physical as choice (choice.id)}
              <Checkbox
                name={`${entry.worker.id}/${choice.field}/${choice.id}`}
                label={choice.label}
                description={choice.label === choice.id ? undefined : choice.id}
                class="min-w-0 break-words"
                bind:checked={() => choice.checked, (value) => change(choice, value)}
                disabled={disabled(choice)}
              />
            {/each}
          </fieldset>
        {/if}
      {/if}
    </div>
  </Disclosure>
{/if}
