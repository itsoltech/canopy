<script lang="ts">
  import { browser } from "$app/env";
  import ActivityNotchPlacementRows from "#lib/features/settings/ActivityNotchPlacementRows.svelte";
  import DeviceChoiceRow from "#lib/features/settings/DeviceChoiceRow.svelte";
  import { deviceDefaults, devicePreferences as device } from "#lib/features/settings/device-preferences.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";

  const supported = browser && Boolean(window.canopyDesktop?.setActivityNotch);
  let placementRows = $state<ActivityNotchPlacementRows>();

  function restoreDefaults() {
    void placementRows?.resetDefaults();
    device.set("activityNotch", deviceDefaults.activityNotch);
  }
</script>

{#if supported}
  <SettingsGroup title="This device">
    {#snippet actions()}
      <Button size="sm" icon="arrow-path" onclick={restoreDefaults}>Restore device defaults</Button>
    {/snippet}
    <DeviceChoiceRow
      preference="activityNotch"
      title="Activity notch"
      description="Show thread and bot activity over your other apps."
      options={[
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ]}
    />
    <!-- A saved position can be reset even when the overlay is off. -->
    <ActivityNotchPlacementRows bind:this={placementRows} enabled={device.values.activityNotch === "on"} />
  </SettingsGroup>
{:else}
  <p class="text-base/6 sm:text-sm/6">Open Canopy Desktop on macOS or Windows to use the activity notch.</p>
{/if}
