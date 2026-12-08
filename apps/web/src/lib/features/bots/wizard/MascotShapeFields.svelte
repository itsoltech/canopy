<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { parseCustomMascotShape } from "@canopy/domain/bot-mascot";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import MascotFace from "../components/MascotFace.svelte";
  import { mascotShapes } from "../mascot.ts";
  import ChoiceGrid from "./ChoiceGrid.svelte";
  import GenerateMascotForm from "./GenerateMascotForm.svelte";
  import type { MascotGeneration } from "./draft.ts";

  let {
    shape,
    color,
    selection,
    generation,
    generating = $bindable(false),
    disabled,
    onchange,
    class: className,
  }: {
    shape: string;
    color: string;
    selection: number;
    generation?: MascotGeneration | undefined;
    generating?: boolean;
    disabled: boolean;
    onchange: (shape: string) => void;
    class?: ClassValue;
  } = $props();

  const modes = [
    { value: "presets", label: "Presets" },
    { value: "generate", label: "Generate" },
  ];

  const shapes = mascotShapes.map((item) => ({ ...item, value: item.id }));
  let mode = $state(untrack(() => (parseCustomMascotShape(shape) ? "generate" : "presets")));
</script>

<div class={["grid min-w-0 gap-2", className]}>
  <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <p class="text-base/6 font-medium sm:text-sm/6">Shape</p>
    {#if generation}
      <SegmentedChoice label="Shape source" options={modes} bind:value={mode} {disabled} />
    {/if}
  </div>
  {#if generation && mode === "generate"}
    <GenerateMascotForm {generation} {disabled} bind:generating onshape={onchange} />
  {:else}
    <ChoiceGrid
      label="Bot shape"
      options={shapes}
      value={shape}
      {onchange}
      {disabled}
      class="grid-cols-5 sm:grid-cols-7"
    >
      {#snippet children(option, selected)}
        <div class={["grid size-10 place-items-center rounded-lg", selected && "ring-2 ring-zinc-950 dark:ring-white"]}>
          <MascotFace
            shape={option.id}
            {color}
            alive={selected}
            playful
            event={selected ? selection : undefined}
            class="size-10"
          />
        </div>
      {/snippet}
    </ChoiceGrid>
  {/if}
</div>
