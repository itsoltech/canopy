<script lang="ts">
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { optionalRailViews } from "#lib/features/navigation/views.ts";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import DeviceChoiceRow from "./DeviceChoiceRow.svelte";
  import { availableTools, optionalTools } from "./optional-tools.ts";
  import { useSettings } from "./settings-state.svelte.ts";

  const options = [
    { value: "on", label: "On" },
    { value: "off", label: "Off" },
  ];

  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  const available = $derived(availableTools(settings, capabilities));
  const tools = $derived(optionalTools.filter((tool) => available[tool.preference]));
</script>

<SettingsGroup
  title="Views"
  description="You can still open hidden views with shortcuts, the command palette or links."
>
  {#each optionalRailViews as { view, preference } (view.id)}
    <DeviceChoiceRow {preference} title={view.label} {options} />
  {/each}
</SettingsGroup>
{#if tools.length}
  <SettingsGroup title="Optional tools" description="Hiding a tool leaves your data and running tasks unchanged.">
    {#each tools as tool (tool.preference)}
      <DeviceChoiceRow {...tool} {options} />
    {/each}
  </SettingsGroup>
{/if}
