<script lang="ts">
  import { navigationViewDefaults } from "@canopy/client-state/device-view";
  import { tips } from "@canopy/client-state/discovery/tips";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { navigationTarget } from "#lib/features/explore/navigation-help.ts";
  import { optionalRailViews, views } from "#lib/features/navigation/views.ts";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import DeviceChoiceRow from "./DeviceChoiceRow.svelte";
  import PreferenceRow from "./PreferenceRow.svelte";
  import { devicePreferences as device } from "./device-preferences.svelte.ts";
  import { availableTools, optionalTools } from "./optional-tools.ts";
  import { useSettings } from "./settings-state.svelte.ts";
  import { useSettingsRoute } from "./settings-route.ts";

  const options = [
    { value: "on", label: "On" },
    { value: "off", label: "Off" },
  ];

  const settings = useSettings();
  const route = useSettingsRoute();
  const capabilities = useGatewayCapabilities();
  const available = $derived(availableTools(settings, capabilities));
  const tools = $derived(optionalTools.filter((tool) => available[tool.preference]));
  const supported = $derived(settings.user.general?.tipsAndExamples !== undefined);
  const showTaskOptions = $derived(settings.tipsEnabled && settings.moduleEnabled("threads"));

  // Only a known help destination can move focus. Following the link never changes the preference.
  $effect(() => {
    const name = navigationTarget(route.url.searchParams.get("locate"));

    if (!name || route.url.hash !== "#topic-navigation" || !route.inOverlay || !settings.loaded) return;

    const frame = requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>(`[role="tabpanel"]:not([hidden]) input[name="${name}"]`);

      if (!input) return;
      input.scrollIntoView({ block: "center" });
      input.focus({ preventScroll: true, focusVisible: true });
      void route.consumeQuery("locate");
    });

    return () => cancelAnimationFrame(frame);
  });
</script>

{#snippet navigationChoice(key: keyof typeof navigationViewDefaults, title: string, description?: string)}
  {@const fallback = navigationViewDefaults[key]}
  <PreferenceRow
    {title}
    {description}
    changed={device.view[key] !== fallback}
    onreset={() => device.setView({ [key]: fallback })}
  >
    {#snippet control()}
      <Switch
        name={key}
        label={title}
        checked={device.view[key]}
        onchange={(checked) => device.setView({ [key]: checked })}
      />
    {/snippet}
  </PreferenceRow>
{/snippet}

<SettingsGroup title="Account">
  <SettingsRow title={tips.label} description={supported ? tips.description : tips.unavailable}>
    {#snippet control()}
      <Switch
        name="tipsAndExamples"
        label={tips.label}
        disabled={!supported || settings.saving > 0}
        checked={settings.tipsEnabled}
        onchange={(tipsAndExamples) => void settings.updateGeneral({ tipsAndExamples })}
      />
    {/snippet}
  </SettingsRow>
</SettingsGroup>
<SettingsGroup
  title="Views"
  description="Choose shortcuts for this device. You can still open hidden views from the command palette or a link."
>
  <DeviceChoiceRow
    preference="navigationLabels"
    title="Navigation labels"
    description="On new installations, Automatic shows names in wide windows at Standard density."
    options={[
      { value: "auto", label: "Automatic" },
      { value: "icons", label: "Icons only" },
      { value: "labels", label: "Icons and names" },
    ]}
  />
  <DeviceChoiceRow
    preference="showNavigationLabelToggle"
    title="Label toggle"
    description="Show a button above the views to turn labels on or off."
    {options}
  />
  {#each optionalRailViews as { view, preference } (view.id)}
    {#if view.id !== "autoresearch" || capabilities?.confirms(view.home)}
      <DeviceChoiceRow {preference} title={view.label} {options} />
    {/if}
  {/each}
  {#if settings.moduleEnabled("threads")}
    {@render navigationChoice("showTodayView", views.today.label)}
  {/if}
  {#if settings.tipsEnabled}
    {@render navigationChoice("showExplore", views.explore.label)}
  {/if}
</SettingsGroup>
{#if tools.length || showTaskOptions}
  <SettingsGroup title="Optional tools" description="Running tasks continue when you turn off a tool.">
    {#if showTaskOptions}
      {@render navigationChoice(
        "taskSuggestions",
        "Task suggestions",
        "Show examples and suggest actions for files and links in new threads.",
      )}
      {@render navigationChoice(
        "repeatSuggestions",
        "Suggestions for repeated tasks",
        "Turning this off clears the task patterns Canopy uses on this device to suggest schedules.",
      )}
    {/if}
    {#each tools as tool (tool.preference)}
      <DeviceChoiceRow {...tool} {options} />
    {/each}
  </SettingsGroup>
{/if}
