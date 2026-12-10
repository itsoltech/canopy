<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Input from "#lib/shared/ui/Input.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import Select from "#lib/shared/ui/Select.svelte";
  import McpSettingRow from "./McpSettingRow.svelte";

  /** Port row: Automatic or Manual; Manual adds the number field beside the choice, which owns the error. */
  let {
    name,
    label,
    disabled,
    port,
    automaticPort,
    mode = $bindable(),
    value = $bindable(),
    error,
    class: className,
  }: {
    name: string;
    label: string;
    disabled: boolean;
    port: number;
    automaticPort: number;
    mode: string;
    value: string;
    error: string;
    class?: ClassValue;
  } = $props();

  const id = $props.id();

  const options = $derived([
    { value: "automatic", label: automaticPort ? `Automatic (${automaticPort})` : "Automatic" },
    { value: "manual", label: "Manual" },
  ]);
</script>

<McpSettingRow {label} {error} invalid={false} class={className}>
  <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
    <Select
      name="{name}-selection"
      {options}
      {disabled}
      class={mode === "manual" ? "" : "col-span-2"}
      bind:value={mode}
      onchange={(choice) => {
        if (choice === "manual" && !value && port) value = String(port);
      }}
    />
    {#if mode === "manual"}
      <div class="w-24" in:rise>
        <Input
          id="{id}-number"
          {name}
          aria-label="{label} number"
          aria-invalid={Boolean(error) || undefined}
          inputmode="numeric"
          autocomplete="off"
          class="tabular-nums"
          {disabled}
          bind:value
        />
      </div>
    {/if}
  </div>
</McpSettingRow>
