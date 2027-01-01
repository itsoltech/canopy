<script lang="ts">
  import { page } from "$app/state";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { findTask } from "#lib/features/explore/catalog.ts";
  import AskCanopy from "#lib/features/explore/AskCanopy.svelte";
  import TaskLibrary from "#lib/features/explore/TaskLibrary.svelte";
  import TaskDetail from "#lib/features/explore/TaskDetail.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";

  const settings = useSettings();
  const params = $derived(page.url.searchParams);
  const task = $derived(findTask(params.get("task") ?? ""));
  const project = $derived(params.get("project") || undefined);
  const help = $derived(params.has("help"));
  const library = $derived(project ? `/explore?project=${encodeURIComponent(project)}` : "/explore");
  const heading = $derived(task?.group ?? (help ? "Ask about Canopy" : ""));
  let query = $state("");
  let question = $state("");

  usePageTitle(() => [task?.title ?? heading, "Explore Canopy"].filter(Boolean));
</script>

<div class="flex size-full min-h-0 min-w-0 flex-col">
  <TopBar>
    <Crumb href={heading ? library : undefined}>Explore Canopy</Crumb>
    {#if heading}<Crumb>{heading}</Crumb>{/if}
    {#snippet actions()}
      {#if settings.tipsEnabled}
        <DropdownMenu label="Explore options" placement="bottom-end" sheet>
          {#snippet trigger(props)}<IconButton
              icon="ellipsis-horizontal"
              label="Explore options"
              {...props}
            />{/snippet}
          <MenuItem onselect={() => devicePreferences.setView({ showExplore: !devicePreferences.view.showExplore })}>
            {devicePreferences.view.showExplore ? "Hide from sidebar" : "Show in sidebar"}
          </MenuItem>
        </DropdownMenu>
      {/if}
    {/snippet}
  </TopBar>
  {#key task?.id ?? help}
    <div class="@container min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div class={["mx-auto w-full px-5 pt-5 pb-12 @xl:px-8 @xl:pt-10", task || help ? "max-w-2xl" : "max-w-4xl"]}>
        {#if task}
          <TaskDetail {task} />
        {:else if help}
          <AskCanopy bind:question {project} />
        {:else}
          <TaskLibrary {project} bind:query onask={() => (question = query)} />
        {/if}
      </div>
    </div>
  {/key}
</div>
