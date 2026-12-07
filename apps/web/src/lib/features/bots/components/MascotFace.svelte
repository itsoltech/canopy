<script lang="ts">
  import type { MascotMorph } from "../mascot-morph.svelte.ts";
  import type { ClassValue } from "svelte/elements";
  import {
    defaultAppearance,
    mascotGlassPalette,
    mascotShapes,
    normalizeColor,
    type Mascot,
    type MascotShapeId,
  } from "../mascot.ts";
  import { mascotBehaviour, type MascotState } from "../behaviour.ts";

  /** A shared 40×40 frosted-glass drawing, from tiny avatars to the wizard's large preview. */
  let {
    shape = "round",
    color,
    blink = false,
    label,
    alive = true,
    state = "idle",
    event,
    reaction,
    playful = false,
    morph,
    legacy,
    class: className,
  }: {
    shape?: MascotShapeId;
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

  const uid = $props.id();
  const shapeDefinition = $derived(legacy?.shape ?? mascotShapes.find((s) => s.id === shape) ?? mascotShapes[0]);
  const body = $derived(morph?.drawing ?? shapeDefinition);
  const customColor = $derived(normalizeColor(color ?? ""));
  const fill = $derived(customColor ?? (legacy ? legacy.tone.bodyColor : defaultAppearance.color));
  const glass = $derived(mascotGlassPalette(fill));
  const eyeX = [16, 24];
</script>

<svg
  use:mascotBehaviour={{
    shape: shapeDefinition,
    morph,
    alive,
    state,
    event,
    reaction,
    playful,
    pupils: legacy?.eyes === "round",
  }}
  data-mascot
  data-state={state}
  viewBox="0 0 40 40"
  class={["shrink-0", className]}
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
>
  <defs>
    <linearGradient id="{uid}-base" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color={glass.highlight} class="mascot-stop" />
      <stop offset="52%" stop-color={glass.base} class="mascot-stop" />
      <stop offset="100%" stop-color={glass.shadow} class="mascot-stop" />
    </linearGradient>
    <radialGradient id="{uid}-core" cx="50%" cy="58%" r="54%">
      <stop offset="0%" stop-color={glass.spec} stop-opacity="0.38" class="mascot-stop" />
      <stop offset="52%" stop-color={glass.highlight} stop-opacity="0.16" class="mascot-stop" />
      <stop offset="100%" stop-color={glass.highlight} stop-opacity="0" class="mascot-stop" />
    </radialGradient>
    <linearGradient id="{uid}-glaze" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.48" />
      <stop offset="38%" stop-color="#ffffff" stop-opacity="0.08" />
      <stop offset="56%" stop-color="#ffffff" stop-opacity="0" />
      <stop offset="78%" stop-color={glass.deepShadow} stop-opacity="0" class="mascot-stop" />
      <stop offset="100%" stop-color={glass.deepShadow} stop-opacity="0.28" class="mascot-stop" />
    </linearGradient>
    <linearGradient id="{uid}-rim" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.72" />
      <stop offset="45%" stop-color="#ffffff" stop-opacity="0.18" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.36" />
    </linearGradient>
    <linearGradient id="{uid}-eye" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color={glass.eyeTop} class="mascot-stop" />
      <stop offset="100%" stop-color={glass.eyeBottom} class="mascot-stop" />
    </linearGradient>
    <radialGradient id="{uid}-glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color={glass.glow} stop-opacity="0.24" class="mascot-stop" />
      <stop offset="100%" stop-color={glass.glow} stop-opacity="0" class="mascot-stop" />
    </radialGradient>
  </defs>

  <!-- The working loader's side dots: copies of the body that the coordinator fans out. Hidden at rest. -->
  <g data-mascot-dots opacity="0">
    {#each [0, 1] as side (side)}
      <g data-mascot-dot>
        <path
          d={body.body}
          fill="url(#{uid}-base)"
          fill-opacity="0.93"
          stroke="url(#{uid}-rim)"
          stroke-width="1.2"
          stroke-linejoin="round"
        />
      </g>
    {/each}
  </g>
  <g data-mascot-morph>
    <ellipse cx="20" cy="36.2" rx="11" ry="2.4" fill="url(#{uid}-glow)" />
    <g data-mascot-character>
      <path
        d={body.body}
        fill="url(#{uid}-base)"
        fill-opacity="0.93"
        stroke={glass.shadow}
        stroke-opacity="0.2"
        stroke-width="0.9"
        stroke-linejoin="round"
      />
      <path d={body.body} fill="url(#{uid}-core)" />
      <path
        d={body.body}
        fill="url(#{uid}-glaze)"
        stroke="url(#{uid}-rim)"
        stroke-width="0.9"
        stroke-linejoin="round"
      />
      <g data-mascot-face>
        <g data-mascot-lids class:blinking={blink}>
          {#if legacy?.eyes === "round"}
            {#each eyeX as x (x)}<circle cx={x} cy={body.eyeY} r="3.2" fill="#ffffff" />{/each}
          {/if}
          <g data-mascot-gaze>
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
                <circle cx={x + legacy.gaze * 0.9 - 0.45} cy={body.eyeY - 0.15} r="0.45" fill="#ffffff" opacity="0.9" />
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

<style>
  .mascot-stop {
    transition: stop-color var(--duration-fast) var(--ease-in-out);
  }
  :global(:where(html:not([data-motion="full"]))) {
    .mascot-stop {
      transition: none;
    }
  }
</style>
