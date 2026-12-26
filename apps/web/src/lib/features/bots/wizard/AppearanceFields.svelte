<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { ClassValue } from "svelte/elements";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { mascotColors, normalizeColor } from "../mascot.ts";
  import { nameError, type MascotGeneration } from "./draft.ts";
  import ChoiceGrid from "./ChoiceGrid.svelte";
  import CustomColorPicker from "#lib/shared/ui/CustomColorPicker.svelte";
  import MascotPreview from "./MascotPreview.svelte";
  import MascotShapeFields from "./MascotShapeFields.svelte";

  /** Shared by create and edit; no provider/backend dependency. */
  let {
    name = $bindable(""),
    shape = $bindable("round"),
    color = $bindable("#f97316"),
    existingNames,
    originalName,
    submitted = false,
    creating = false,
    disabled = false,
    generation,
    generating = $bindable(false),
    children,
    class: className,
  }: {
    name?: string;
    shape?: string;
    color?: string;
    existingNames: readonly string[];
    originalName?: string | undefined;
    submitted?: boolean;
    creating?: boolean;
    disabled?: boolean;
    generation?: MascotGeneration | undefined;
    generating?: boolean;
    children?: Snippet;
    class?: ClassValue;
  } = $props();

  const finePointer = new MediaQuery("(pointer: fine)");
  let touched = $state(false);
  let expanded = $state(false);
  let customOpen = $state(false);
  let selection = $state(0);
  const colors = [...mascotColors, { label: "Custom color", value: "custom" }];
  const selectedColor = $derived(customOpen || !mascotColors.some((c) => c.value === color) ? "custom" : color);

  $effect(() => {
    if (creating && !expanded && !normalizeColor(color)) expanded = true;
  });
</script>

<div class={["grid min-w-0 gap-4", className]}>
  <div class="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] items-center gap-3">
    <MascotPreview {shape} {color} {name} {selection} compact />
    <Field
      label="Name your bot"
      error={touched || submitted ? nameError(name, existingNames, originalName) : undefined}
    >
      <Input
        bind:value={name}
        name="bot-name"
        data-guide={creating && (!name.trim() || (submitted && nameError(name, existingNames, originalName)))
          ? "bot-name"
          : undefined}
        maxlength={80}
        placeholder="e.g. Orbit"
        autocomplete="off"
        data-autofocus={!creating || finePointer.current || undefined}
        {disabled}
        onblur={() => (touched = true)}
      />
    </Field>
  </div>
  {@render children?.()}
  {#if creating}
    <Disclosure bind:open={expanded} align="center" summaryClass="min-h-11">
      {#snippet summary()}<span class="text-base/6 font-medium sm:text-sm/6">Edit appearance</span>{/snippet}
      <div class="grid min-w-0 gap-4 pt-3">{@render options()}</div>
    </Disclosure>
  {:else}
    {@render options()}
  {/if}
</div>

{#snippet options()}
  <MascotShapeFields
    {shape}
    {color}
    {selection}
    {generation}
    {disabled}
    bind:generating
    onchange={(value) => {
      shape = value;
      selection++;
    }}
  />
  <div class="grid gap-2">
    <p class="text-base/6 font-medium sm:text-sm/6">Color</p>
    <ChoiceGrid
      label="Bot color"
      options={colors}
      value={selectedColor}
      {disabled}
      class="grid-cols-6 sm:grid-cols-12"
      onchange={(v) => {
        customOpen = v === "custom";
        if (v !== "custom") color = v;
      }}
    >
      {#snippet children(option, selected)}
        <span
          class={[
            "grid size-6 place-items-center rounded-full ring-1 ring-black/10 ring-inset dark:ring-white/15",
            selected && "outline-2 outline-offset-3 outline-zinc-950 dark:outline-white",
            option.value === "custom" ? "custom-swatch" : "bg-(--swatch)",
          ]}
          style:--swatch={option.value === "custom" ? undefined : option.value}
        >
          {#if option.value === "custom"}<Icon name="plus" class="text-white" />{/if}
        </span>
      {/snippet}
    </ChoiceGrid>
    {#if selectedColor === "custom"}<CustomColorPicker bind:value={color} {disabled} />{/if}
  </div>
{/snippet}

<style>
  .custom-swatch {
    background: conic-gradient(#ef4444, #fbbf24, #14b8a6, #3b82f6, #8b5cf6, #ec4899, #ef4444);
  }
</style>
