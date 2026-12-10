<script lang="ts">
  import { page } from "$app/state";
  import { pluginInstallations } from "#lib/features/plugins/installation/state.svelte.ts";
  import PluginSurface from "#lib/features/plugins/host/PluginSurface.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";

  const plugin = $derived(pluginInstallations.active.find(({ manifest }) => manifest.id === page.params.pluginId));

  const command = $derived(
    plugin?.manifest.contributions.commands?.find(
      (entry) => entry.id === page.params.commandId && entry.presentation === "page",
    ),
  );

  usePageTitle(() => [command?.title ?? "Plugins"]);
</script>

<div class="flex h-full min-h-0 flex-col">
  <TopBar>
    <Crumb>Plugins</Crumb>
    {#if command}<Crumb>{command.title}</Crumb>{/if}
  </TopBar>
  <div class="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
    {#if plugin && command}
      {#key plugin.digest + ":" + command.id}
        <PluginSurface
          {plugin}
          render={command.run}
          activity={command.activity}
          activityOrigin={page.state.pluginActivityOrigin}
          model={{}}
          eventType="command"
        />
      {/key}
    {:else if pluginInstallations.ready}
      <div class="flex flex-col items-start gap-3">
        <p class="text-sm text-muted">This plugin page is unavailable.</p>
        <ButtonLink href="/settings/plugins" variant="secondary">Open Plugins</ButtonLink>
      </div>
    {/if}
  </div>
</div>
