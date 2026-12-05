<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { createMascotMorph } from "../mascot-morph.svelte.ts";
  import MascotFace from "../components/MascotFace.svelte";
  import { defaultAppearance, normalizeColor, type MascotShapeId } from "../mascot.ts";

  let {
    shape,
    color,
    name,
    selection,
    compact = false,
    class: className,
  }: {
    shape: MascotShapeId;
    color: string;
    name: string;
    selection: number;
    compact?: boolean;
    class?: ClassValue;
  } = $props();

  const morph = createMascotMorph();
  let displayedColor = $state(defaultAppearance.color);
  let play = $state(0);
  const event = $derived(selection + play);

  $effect(() => {
    const valid = normalizeColor(color);

    if (valid) displayedColor = valid;
  });
</script>

<div class={["grid min-w-0 justify-items-center", className]}>
  <button
    type="button"
    class={[
      "grid cursor-pointer rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand-500",
      compact ? "size-16" : "size-28 sm:size-32",
    ]}
    aria-label={`Play with ${name.trim() || "your bot"}`}
    onclick={() => play++}
  >
    <MascotFace {shape} color={displayedColor} reaction={name} {event} playful {morph} class="size-full" />
  </button>
</div>
