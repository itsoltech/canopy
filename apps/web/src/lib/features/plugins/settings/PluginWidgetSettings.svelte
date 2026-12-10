<script lang="ts">
  import { browser } from "$app/env";
  import { onMount } from "svelte";
  import type { ActivityNotchDisplay } from "@canopy/ui/desktop";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import WidgetPositionRow from "./WidgetPositionRow.svelte";
  import { pluginInstallations, type PluginPackage } from "../installation/state.svelte.ts";

  let { plugin }: { plugin: PluginPackage } = $props();

  type Patch = Parameters<typeof pluginInstallations.setWidgetPlacement>[1];

  const bridge = browser ? window.canopyDesktop?.pluginWidgets : undefined;
  const placement = $derived(pluginInstallations.widgetPlacementFor(plugin));
  let displays = $state.raw<readonly ActivityNotchDisplay[]>([]);
  let saving = $state(false);
  let failedPatch = $state<Patch>();
  let displayError = $state(false);
  let controlVersion = $state(0);

  const missing = $derived(placement.display !== undefined && !displays.some(({ id }) => id === placement.display));

  const displayOptions = $derived([
    { value: "main", label: "Main display" },
    ...displays.map(({ id, label, width, height, main }, index) => ({
      value: String(id),
      label: label || `Display ${index + 1}`,
      description: `${width} × ${height}${main ? ", main display" : ""}`,
    })),
    ...(missing
      ? [{ value: "missing", label: "Disconnected display", description: "The widget uses the main display." }]
      : []),
  ]);

  onMount(() => {
    if (!bridge) return;
    let updated = false;

    const unsubscribe = bridge.onDisplays((next) => {
      updated = true;
      displays = next;
      displayError = false;
    });

    void bridge.displays().then(
      (next) => {
        if (!updated) displays = next;
      },
      () => {
        if (!updated) displayError = true;
      },
    );

    return () => {
      updated = true;
      unsubscribe();
    };
  });

  async function save(patch: Patch) {
    if (saving) return;
    saving = true;
    failedPatch = undefined;

    try {
      await pluginInstallations.setWidgetPlacement(plugin, patch);
    } catch {
      failedPatch = patch;
      controlVersion++;
    } finally {
      saving = false;
    }
  }

  function changeDisplay(value: string) {
    if (value === "main") void save({ display: undefined });
    else if (displays.some(({ id }) => String(id) === value)) void save({ display: Number(value) });
  }
</script>

<SettingsGroup title="Desktop widget">
  {#if bridge}
    {#key controlVersion}
      <SettingsRow title="Show on desktop" description="Keep the widget visible even when Canopy is minimized.">
        {#snippet control()}
          <Switch
            name="desktop-widget"
            label="Show on desktop"
            checked={placement.enabled}
            disabled={saving}
            onchange={(enabled) => void save({ enabled })}
          />
        {/snippet}
      </SettingsRow>
      <SettingsRow title="Display">
        {#snippet control()}
          <div class="w-48 max-w-full">
            <Select
              aria-label="Display"
              options={displayOptions}
              value={missing ? "missing" : placement.display === undefined ? "main" : String(placement.display)}
              disabled={saving}
              onchange={changeDisplay}
            />
          </div>
        {/snippet}
        {#if displayError}<Alert tone="error" class="mt-2">
            Could not list displays. Reopen these settings to try again.
          </Alert>{/if}
      </SettingsRow>
      <WidgetPositionRow
        name="x"
        title="Horizontal position"
        description="0% is left and 100% is right."
        value={placement.x}
        {saving}
        onchange={(x) => void save({ x })}
      />
      <WidgetPositionRow
        name="y"
        title="Vertical position"
        description="0% is top and 100% is bottom."
        value={placement.y}
        {saving}
        onchange={(y) => void save({ y })}
      />
    {/key}
  {:else}
    <p class="px-4 py-3.5 text-base/6 text-zinc-600 sm:text-sm/6 dark:text-zinc-400">
      Available in Canopy Desktop on macOS and Windows.
    </p>
  {/if}
</SettingsGroup>

{#if failedPatch}
  {@const patch = failedPatch}
  <Alert tone="error">
    Could not save the widget settings.
    {#snippet actions()}<Button size="sm" onclick={() => void save(patch)}>Retry</Button>{/snippet}
  </Alert>
{/if}
