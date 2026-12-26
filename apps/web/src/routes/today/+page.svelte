<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import TodayOverview from "#lib/features/today/TodayOverview.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";

  usePageTitle(() => ["Today"]);
</script>

<div class="flex size-full min-h-0 min-w-0 flex-col">
  <TopBar>
    <Crumb>Today</Crumb>
    {#snippet actions()}
      <DropdownMenu label="Today options" placement="bottom-end" sheet>
        {#snippet trigger(props)}<IconButton icon="ellipsis-horizontal" label="Today options" {...props} />{/snippet}
        <MenuItem onselect={() => devicePreferences.setView({ showTodayView: !devicePreferences.view.showTodayView })}>
          {devicePreferences.view.showTodayView ? "Hide from sidebar" : "Show in sidebar"}
        </MenuItem>
      </DropdownMenu>
    {/snippet}
  </TopBar>
  <TodayOverview />
</div>
