<script lang="ts">
  import { ProviderConfigurationMode } from "@canopy/contracts";
  import { codexHomeDescription, codexHomeModes, defaultCodexHomeMode } from "@canopy/domain/provider-instances";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { blurOnEnter } from "./definition-edits.ts";
  import { configurationModes, selectConfiguration, type UserConfigurationDraft } from "./user-configuration.ts";

  let {
    value = $bindable(),
    inherited,
    codexId,
    prefix,
    oncommit,
  }: {
    value: UserConfigurationDraft | undefined;
    inherited?: UserConfigurationDraft;
    codexId?: string;
    prefix: string;
    oncommit?: (configuration: UserConfigurationDraft) => void;
  } = $props();

  const codex = $derived(codexId !== undefined);

  const defaultMode = $derived(
    codexId !== undefined ? defaultCodexHomeMode(codexId) : ProviderConfigurationMode.ISOLATED,
  );

  const modes = $derived(codex ? codexHomeModes : configurationModes);

  const selection = $derived(
    value ? (modes.find((option) => option.mode === (value?.mode || defaultMode))?.value ?? "isolated") : "inherit",
  );

  const inheritedLabel = $derived(modes.find((option) => option.mode === (inherited?.mode || defaultMode))?.label);

  const options = $derived([
    ...(inherited
      ? [
          codex
            ? { value: "inherit", label: `Inherit definition (${inheritedLabel})` }
            : { value: "inherit", label: "Use “All workers” settings", description: inheritedLabel },
        ]
      : []),
    ...modes,
  ]);

  const description = $derived(
    codex
      ? codexHomeDescription
      : !value
        ? "Uses the settings and folder chosen for all workers."
        : configurationModes.find((option) => option.value === selection)?.description,
  );

  function commit(configuration = value) {
    if (configuration) oncommit?.({ ...configuration });
  }

  function setOption(option: "instructions" | "skills" | "hooks", checked: boolean) {
    if (!value) return;
    value[option] = checked;
    commit();
  }
</script>

<div class="settings-form">
  <Field layout="row" label={codex ? "Codex home" : "Settings and history"} {description}>
    <Select
      name="{prefix}-configuration"
      value={selection}
      {options}
      onchange={(selected) => {
        value = selectConfiguration(selected, value ?? inherited, codex);
        commit(value);
      }}
    />
  </Field>
  {#if !codex && value && value.mode !== ProviderConfigurationMode.ISOLATED}
    <Field
      layout="row"
      label="Claude settings folder"
      description="Leave empty for the default Claude folder, or enter a folder such as your Claude login folder."
    >
      <Input
        name="{prefix}-configuration-source"
        bind:value={value.sourcePath}
        onchange={() => commit()}
        onkeydown={oncommit ? blurOnEnter : undefined}
        placeholder="~/.claude"
        autocomplete="off"
        spellcheck="false"
        class="font-mono"
      />
    </Field>
    <div class="grid gap-2 py-2">
      <Checkbox
        name="{prefix}-instructions"
        label="Global instructions"
        bind:checked={() => value?.instructions ?? false, (checked) => setOption("instructions", checked)}
      />
      <Checkbox
        name="{prefix}-skills"
        label="Personal skills"
        bind:checked={() => value?.skills ?? false, (checked) => setOption("skills", checked)}
      />
      <Checkbox
        name="{prefix}-hooks"
        label="Hooks"
        description="Runs local commands that can approve tool use without asking."
        bind:checked={() => value?.hooks ?? false, (checked) => setOption("hooks", checked)}
      />
    </div>
  {/if}
</div>
