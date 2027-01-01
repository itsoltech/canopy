<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { moduleChoices, moduleSettingsDescription } from "@canopy/ui/settings";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import PreferenceRow from "./PreferenceRow.svelte";
  import { useSettings } from "./settings-state.svelte.ts";

  let { class: className }: { class?: ClassValue } = $props();
  const settings = useSettings();
</script>

<SettingsGroup title="Modules" description={moduleSettingsDescription} class={className}>
  {#each moduleChoices as module (module.value)}
    {@const enabled = settings.moduleEnabled(module.value)}
    {@const last = enabled && settings.enabledModules.length === 1}
    <PreferenceRow
      title={module.label}
      description={last ? `Turn on ${module.other} before turning off ${module.label}.` : module.description}
      changed={!enabled}
      onreset={() => settings.setModuleEnabled(module.value, true)}
    >
      {#snippet control()}
        <span class="flex" data-guide={enabled ? `module-${module.value}-on` : `module-${module.value}`}>
          <Switch
            name={module.value}
            label={module.label}
            checked={enabled}
            disabled={last || !settings.loaded}
            onchange={(on) => settings.setModuleEnabled(module.value, on)}
          />
        </span>
      {/snippet}
    </PreferenceRow>
  {/each}
</SettingsGroup>
