<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import {
    canEditDeviceSharing,
    deviceDescription,
    sharingChoices,
    type DeviceSharingChoice,
    type ToolWorker,
  } from "@canopy/domain/agent-tool-settings";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { formatDateTime } from "#lib/shared/format.ts";
  import type { AgentToolActions } from "./agent-tools.svelte.ts";

  let {
    entry,
    item,
    actions,
    busy,
  }: { entry: ToolWorker; item: ui.WorkerAgentTool; actions: AgentToolActions; busy: boolean } = $props();

  const overview = useOverview();
  const inventory = $derived(item.tool?.deviceInventory);
  const choices = $derived(sharingChoices(item, overview.ownProjects));
  const editable = $derived(canEditDeviceSharing(entry, item));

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
        <fieldset class="grid min-w-0 gap-2">
          <legend class="mb-1 text-sm/5 font-medium text-ink">Share with projects</legend>
          <p class="text-sm/5 text-muted">
            Agents in these projects can use this worker’s emulators and simulators from other workers.
          </p>
          {#each choices.projects as choice (choice.id)}{@render option(choice)}{/each}
        </fieldset>
        {#if choices.physical.length}
          <fieldset class="grid min-w-0 gap-2">
            <legend class="mb-1 text-sm/5 font-medium text-ink">Share physical devices</legend>
            <p class="text-sm/5 text-muted">Choose the physical devices these projects can use.</p>
            {#each choices.physical as choice (choice.id)}{@render option(
                choice,
                choice.label === choice.id ? undefined : choice.id,
              )}{/each}
          </fieldset>
        {/if}
      {/if}
    </div>
  </Disclosure>
{/if}

{#snippet option(choice: DeviceSharingChoice, detail?: string)}
  <Checkbox
    name={`${entry.worker.id}/${choice.field}/${choice.id}`}
    label={choice.label}
    description={detail}
    class="min-w-0 break-words"
    bind:checked={() => choice.checked, (value) => change(choice, value)}
    disabled={busy ||
      overview.connection !== "live" ||
      (!choice.checked && (!entry.worker.online || !item.remoteDeviceSupported))}
  />
{/snippet}
