<script lang="ts">
  import {
    isPluginSettingValue,
    PLUGIN_SETTING_TEXT_MAX_UNITS,
    type PluginSettingField,
    type PluginSettingValue,
  } from "@canopy/domain/plugin-package";
  import { isString } from "#lib/shared/json.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { PluginImportError } from "../installation/package.ts";
  import { pluginInstallations, type PluginPackage } from "../installation/state.svelte.ts";

  let { plugin, field }: { plugin: PluginPackage; field: PluginSettingField } = $props();

  const saved = $derived(pluginInstallations.settingsFor(plugin)[field.id]);
  const value = $derived(isPluginSettingValue(field, saved) ? saved : field.default);
  let saving = $state(false);
  let error = $state("");
  let controlVersion = $state(0);

  async function save(next: PluginSettingValue) {
    if (saving || next === value) return;
    saving = true;
    error = "";

    try {
      await pluginInstallations.setSetting(plugin, field.id, next);
    } catch (reason) {
      error = reason instanceof PluginImportError ? reason.message : "Could not save this setting. Try again.";
      controlVersion++;
    } finally {
      saving = false;
    }
  }
</script>

<SettingsRow
  title={field.label}
  description={field.description}
  class="[&_.settings-row-copy]:wrap-anywhere [&_.settings-row-copy>div>p]:whitespace-normal"
>
  {#snippet control()}
    {#key controlVersion}
      {#if field.type === "toggle"}
        <Switch name={field.id} label={field.label} checked={value === true} disabled={saving} onchange={save} />
      {:else if field.type === "select"}
        <div class="w-48 max-w-full">
          <Select aria-label={field.label} options={field.options} {value} disabled={saving} onchange={save} />
        </div>
      {:else}
        <div class="w-48 max-w-full">
          <Input
            name={field.id}
            aria-label={field.label}
            value={isString(value) ? value : field.default}
            maxlength={PLUGIN_SETTING_TEXT_MAX_UNITS}
            readonly={saving}
            onchange={(event) => void save(event.currentTarget.value)}
            onkeydown={(event) => {
              if (event.key === "Enter" && !event.isComposing) event.currentTarget.blur();
            }}
          />
        </div>
      {/if}
    {/key}
  {/snippet}
  {#if error}<Alert tone="error" class="mt-2">{error}</Alert>{/if}
</SettingsRow>
