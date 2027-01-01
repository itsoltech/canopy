<script lang="ts">
  import type { MascotMorph } from "../mascot-morph.svelte.ts";
  import type { ClassValue } from "svelte/elements";
  import {
    defaultAppearance,
    mascotGlassLayers,
    mascotGlassPalette,
    mascotShapes,
    normalizeColor,
    resolveMascotShape,
    type Mascot,
  } from "../mascot.ts";
  import { mascotBehaviour, type MascotState } from "../behaviour.ts";
  import type { MascotMatrices } from "../mascot-parts.ts";
  import MascotLayers from "./MascotLayers.svelte";
  import MascotWave from "./MascotWave.svelte";
  import MascotGlassDefs from "./MascotGlassDefs.svelte";

  /** A shared 40×40 frosted-glass drawing, from tiny avatars to the wizard's large preview. */
  let {
    shape = "round",
    color,
    blink = false,
    label,
    alive = true,
    state: expression = "idle",
    event,
    reaction,
    playful = false,
    morph,
    legacy,
    class: className,
  }: {
    shape?: string;
    color?: string;
    blink?: boolean;
    alive?: boolean;
    state?: MascotState;
    event?: unknown;
    reaction?: string;
    playful?: boolean;
    morph?: MascotMorph;
    /** Internal legacy drawing; preserves hashed shapes, colours, pupils and smiles. */
    legacy?: Mascot;
    label?: string;
    class?: ClassValue;
  } = $props();

  let wave = $state.raw<{ period: number; offset: number }>();

  function setWave(value: typeof wave) {
    wave = value;
  }

  let initial = $state.raw<MascotMatrices>();
  let layers = $state.raw<ReturnType<typeof MascotLayers>>();

  function setLayers(pose: MascotMatrices | undefined) {
    if (pose && layers) layers.draw(pose);
    else initial = pose;
  }

  const uid = $props.id();
  const shapeDefinition = $derived(legacy?.shape ?? resolveMascotShape(shape) ?? mascotShapes[0]);
  const body = $derived(morph?.drawing ?? shapeDefinition);
  const customColor = $derived(normalizeColor(color ?? ""));
  const fill = $derived(customColor ?? (legacy ? legacy.tone.bodyColor : defaultAppearance.color));
  const glass = $derived(mascotGlassPalette(fill));
  const eyeX = [16, 24];
</script>

<span class={["relative inline-grid shrink-0", className]}>
  <svg
    use:mascotBehaviour={{
      shape: shapeDefinition,
      setWave,
      setLayers,
      morph,
      alive,
      state: expression,
      event,
      reaction,
      playful,
      pupils: legacy?.eyes === "round",
    }}
    data-mascot
    data-state={expression}
    viewBox="0 0 40 40"
    class="size-full"
    style:opacity={wave || initial ? 0 : undefined}
    role={label ? "img" : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : "true"}
  >
    <MascotGlassDefs {uid} {glass} />

    <!-- The working loader's side dots: copies of the body that the coordinator fans out. Hidden at rest. -->
    <g data-mascot-dots opacity="0">
      {#each [0, 1] as side (side)}
        <g data-mascot-dot>
          <path d={body.body} fill="url(#{uid}-base)" />
        </g>
      {/each}
    </g>
    <g data-mascot-morph>
      <ellipse cx="20" cy="36.2" rx="11" ry="2.4" fill="url(#{uid}-glow)" />
      <g data-mascot-character id="{uid}-character">
        <g id="{uid}-glass">
          {#each mascotGlassLayers as layer (layer)}
            <path d={body.body} fill="url(#{uid}-{layer})" />
          {/each}
          <path d={body.body} fill="#ffffff" filter="url(#{uid}-bevel)" />
        </g>
        <g data-mascot-face>
          <g data-mascot-lids class:blinking={blink}>
            {#if legacy?.eyes === "round"}
              <g id="{uid}-whites"
                >{#each eyeX as x (x)}<circle cx={x} cy={body.eyeY} r="3.2" fill="#ffffff" />{/each}</g
              >
            {/if}
            <g data-mascot-gaze>
              <g id="{uid}-eyes">
                {#each eyeX as x (x)}
                  {#if !legacy}
                    <ellipse cx={x} cy={body.eyeY} rx="1.95" ry="2.95" fill="url(#{uid}-eye)" />
                    <circle
                      cx={x - 0.58}
                      cy={body.eyeY - 0.98}
                      r="0.58"
                      fill="#ffffff"
                      opacity={glass.isDark ? 0.95 : 0.9}
                    />
                    {#if !glass.isDark}
                      <circle cx={x + 0.55} cy={body.eyeY + 1.05} r="0.32" fill="#ffffff" opacity="0.3" />
                    {/if}
                  {:else if legacy.eyes === "round"}
                    <circle cx={x + legacy.gaze * 0.9} cy={body.eyeY + 0.4} r="1.6" fill="#09090b" />
                    <circle
                      cx={x + legacy.gaze * 0.9 - 0.45}
                      cy={body.eyeY - 0.15}
                      r="0.45"
                      fill="#ffffff"
                      opacity="0.9"
                    />
                  {:else if legacy.eyes === "dots"}
                    <circle cx={x} cy={body.eyeY} r="1.95" fill="url(#{uid}-eye)" />
                    <circle
                      cx={x - 0.52}
                      cy={body.eyeY - 0.58}
                      r="0.5"
                      fill="#ffffff"
                      opacity={glass.isDark ? 0.95 : 0.88}
                    />
                  {:else}
                    <path
                      d="M{x - 2.4} {body.eyeY + 0.8}q2.4 -3 4.8 0"
                      fill="none"
                      stroke={glass.eyeStroke}
                      stroke-width="1.65"
                      stroke-linecap="round"
                    />
                  {/if}
                {/each}
              </g>
            </g>
          </g>
          <!-- Happy closed eyes (∩ ∩), shown while the open eyes squeeze shut. -->
          <g data-mascot-joy opacity="0" fill="none" stroke-linecap="round">
            {#each eyeX as x (x)}
              <path
                d="M{x - 2.3} {body.eyeY + 1.5}q2.3 -3.9 4.6 0"
                stroke={glass.deepShadow}
                stroke-opacity="0.26"
                stroke-width="2.5"
              />
              <path d="M{x - 2.3} {body.eyeY + 1.1}q2.3 -3.9 4.6 0" stroke={glass.eyeStroke} stroke-width="1.85" />
            {/each}
          </g>
          {#if legacy?.smile}
            <path
              id="{uid}-smile"
              d="M17.5 {body.eyeY + 4.5}q2.5 2.2 5 0"
              fill="none"
              stroke={glass.eyeStroke}
              stroke-width="1.4"
              stroke-linecap="round"
            />
          {/if}
        </g>
      </g>
    </g>
  </svg>
  {#if initial}
    <MascotLayers bind:this={layers} {uid} {initial} whites={legacy?.eyes === "round"} smile={!!legacy?.smile} />
  {:else if wave}
    <MascotWave {uid} body={body.body} {...wave} />
  {/if}
</span>
