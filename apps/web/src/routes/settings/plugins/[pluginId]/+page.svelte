<script lang="ts">
  import { pluginInstallations } from "#lib/features/plugins/installation/state.svelte.ts";
  import { hasPluginSettings, pluginsSettingsPath } from "#lib/features/plugins/settings/navigation.ts";
  import PluginSettingRow from "#lib/features/plugins/settings/PluginSettingRow.svelte";
  import PluginWidgetSettings from "#lib/features/plugins/settings/PluginWidgetSettings.svelte";
  import SettingsHeading from "#lib/features/settings/SettingsHeading.svelte";
  import { useSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";

  const route = useSettingsRoute();

  const plugin = $derived(
    pluginInstallations.active.find(
      (plugin) => plugin.manifest.id === route.params.pluginId && hasPluginSettings(plugin),
    ),
  );

  const fields = $derived(plugin?.manifest.contributions.settings?.fields);
</script>

{#if plugin}
  <SettingsHeading
    title={plugin.manifest.name}
    description={`Plugin ID ${plugin.manifest.id}`}
    class="[&_h1]:wrap-anywhere [&_h1]:whitespace-normal [&_p]:wrap-anywhere"
  />
  {#key plugin}
    {#if fields?.length}
      <SettingsGroup>
        {#each fields as field (field.id)}
          <PluginSettingRow {plugin} {field} />
        {/each}
      </SettingsGroup>
    {/if}
    {#if plugin.manifest.contributions.desktopWidget}<PluginWidgetSettings {plugin} />{/if}
  {/key}
{:else}
  <SettingsHeading title="Plugin settings" />
  {#if pluginInstallations.error}
    <Alert tone="error">{pluginInstallations.error}</Alert>
  {:else if pluginInstallations.ready}
    <EmptyState
      title="Plugin settings unavailable"
      description={pluginInstallations.safeMode
        ? "Reload Canopy without safe mode to use plugin settings."
        : "A plugin needs to be active to show its settings."}
    >
      {#snippet action()}<ButtonLink href={pluginsSettingsPath} size="sm">Open Plugins</ButtonLink>{/snippet}
    </EmptyState>
  {:else}
    <p role="status" class="text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">Loading plugin settings…</p>
  {/if}
{/if}
