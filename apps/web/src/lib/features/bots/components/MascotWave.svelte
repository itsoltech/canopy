<script lang="ts">
  import { dotScale } from "@canopy/ui/mascot-expression";

  /** Once the spring settles, the three dots only change position and opacity. Animate
   * their HTML wrappers so the compositor can reuse each raster for the entire turn. */
  let { uid, body, period, offset }: { uid: string; body: string; period: number; offset: number } = $props();
</script>

<span class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
  {#each [0, 1, 2] as i (i)}
    <span
      class="wave-dot absolute inset-0"
      style:animation-duration="{period}ms"
      style:animation-delay="{(i / 3 - 1) * period - offset}ms"
    >
      <svg class="size-full" viewBox="0 0 40 40">
        <g transform="translate({20 + (i - 1) * 11} 20) scale({dotScale}) translate(-20 -20)">
          {#if i === 1}
            <ellipse cx="20" cy="36.2" rx="11" ry="2.4" fill="url(#{uid}-glow)" />
            <use href="#{uid}-character" />
          {:else}
            <path d={body} fill="url(#{uid}-base)" />
          {/if}
        </g>
      </svg>
    </span>
  {/each}
</span>

<style>
  /* Match the positive half of the loader sine. The two-unit lift is 5% of the viewBox. */
  .wave-dot {
    animation: wave-dot linear infinite;
  }
  @keyframes wave-dot {
    0% {
      animation-timing-function: cubic-bezier(0.333, 0.524, 0.667, 1);
    }
    0%,
    50%,
    100% {
      opacity: 0.4;
      transform: translateY(0);
    }
    25% {
      opacity: 1;
      transform: translateY(-5%);
      animation-timing-function: cubic-bezier(0.333, 0, 0.667, 0.476);
    }
  }
</style>
