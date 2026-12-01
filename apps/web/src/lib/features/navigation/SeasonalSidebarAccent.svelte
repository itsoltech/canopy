<script lang="ts">
  import { canopyTree } from "@canopy/ui/canopy-tree";
  import { sidebarTreePlacement } from "@canopy/ui/sidebar-art";
  import type { SeasonalAccent } from "./seasonal-accents.ts";

  let { accent }: { accent: SeasonalAccent } = $props();
  const { viewBox, preserveAspectRatio, transform } = sidebarTreePlacement;
  const crownClip = $props.id();
</script>

{#if accent === "snow"}
  <svg class="absolute inset-0 size-full" {viewBox} {preserveAspectRatio} aria-hidden="true" focusable="false">
    <defs>
      <clipPath id={crownClip}><path d={canopyTree.crown} /></clipPath>
    </defs>
    <g {transform} clip-path={"url(#" + crownClip + ")"}>
      <!-- The lower edge crosses all three lobes. The path closes outside the crown. -->
      <path
        class="snow"
        d="M18 38 C34 38 34 24 44 24
           S55 18 63 18 S73 23 80 23 S89 14 95 14
           S102 19 109 19 S116 17 121 18 S132 24 137 27 S144 37 156 38
           V-12 H18 Z"
      />
    </g>
    <g {transform} class="lights">
      <path class="wire" d="M77 34 C95 47 122 48 146 37 M73 55 C99 66 126 62 151 52" />
      <circle class="bulb warm" cx="82" cy="37" r="2" />
      <circle class="bulb red" cx="100" cy="44" r="2" />
      <circle class="bulb green" cx="121" cy="44" r="2" />
      <circle class="bulb warm" cx="141" cy="39" r="2" />
      <circle class="bulb green" cx="80" cy="58" r="2" />
      <circle class="bulb warm" cx="102" cy="63" r="2" />
      <circle class="bulb red" cx="126" cy="60" r="2" />
      <circle class="bulb warm" cx="148" cy="54" r="2" />
    </g>
  </svg>
{/if}

<style>
  .snow {
    fill: light-dark(var(--theme-surface), color-mix(in srgb, var(--theme-surface) 66%, var(--theme-ink)));
    stroke: currentColor;
    stroke-width: 0.85;
    stroke-opacity: 0.32;
    stroke-linejoin: round;
  }

  .wire {
    fill: none;
    stroke: currentColor;
    stroke-width: 0.8;
    stroke-opacity: 0.38;
  }

  .bulb {
    stroke: color-mix(in srgb, var(--theme-surface) 70%, transparent);
    stroke-width: 0.65;
    opacity: 0.82;
  }

  .warm {
    color: #e6b866;
    fill: currentColor;
  }
  .red {
    color: #c97769;
    fill: currentColor;
  }
  .green {
    color: #85b599;
    fill: currentColor;
  }

  :global(.dark) .bulb {
    opacity: 0.95;
    filter: drop-shadow(0 0 2px currentColor);
  }
</style>
