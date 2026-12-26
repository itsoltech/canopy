<script lang="ts">
  import type { PromptEffect } from "@canopy/client-state/playful";
  import { particleDelay, particleInk, particles, promptArt } from "@canopy/ui/prompt-art";

  let { kind }: { kind: PromptEffect } = $props();
</script>

<div aria-hidden="true" class="pointer-events-none flex h-5 items-center overflow-clip select-none">
  {#each particles as i (i)}
    <span
      class={kind}
      style:--i={i}
      style:--direction={i % 2 ? -1 : 1}
      style:--delay={particleDelay(kind, i)}
      style:color={`light-dark(${particleInk(kind, i, false)}, ${particleInk(kind, i, true)})`}
    >
      <svg viewBox="0 0 22 18" class="fill-current" shape-rendering={kind === "zerg" ? "crispEdges" : undefined}>
        {#if kind === "swarm"}
          <path d={promptArt.glint} />
          <path d={promptArt.cursor} class="stroke-surface" stroke-linejoin="round" />
        {:else if kind === "heat"}
          <path
            d={promptArt.steam}
            class="steam fill-none stroke-amber-500"
            stroke-width="1.25"
            stroke-linecap="round"
          />
          <path d={promptArt.flame} />
          <path d={promptArt.ember} class="fill-amber-200" />
        {:else if kind === "idea"}
          {#if i === particles.length - 1}
            <path d={promptArt.bulb} />
            <g fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d={promptArt.filament} class="stroke-surface" />
              <path d={promptArt.rays} stroke="currentColor" />
            </g>
          {:else}
            <path d={promptArt.thought} />
          {/if}
        {:else}
          <path d={promptArt.dust} class="opacity-50" />
          <path d={promptArt.bug} />
          <path d={promptArt.eye} class="fill-surface" />
          <path d={promptArt.legs} class="legs" />
        {/if}
      </svg>
    </span>
  {/each}
</div>

<style>
  span {
    flex: none;
    width: 22px;
    animation: calc(2 * var(--duration-slow)) var(--ease-in-out) calc(var(--delay) * var(--duration-stagger)) both;
  }
  .swarm {
    animation-name: gather;
  }
  .heat {
    animation-name: ignite;
    margin-inline-end: -3px;
  }
  .steam {
    animation: rise-steam var(--duration-slow) ease-out
      calc(var(--delay) * var(--duration-stagger) + var(--duration-fast)) both;
  }
  .zerg {
    animation-name: scurry;
    animation-timing-function: linear;
  }
  .legs {
    animation: step var(--duration-micro) steps(2) alternate 12;
  }
  .idea {
    animation-name: thought;
    margin-inline-end: -9px;
  }
  .idea:last-child {
    animation-name: idea;
    margin-inline-end: 0;
  }
  @keyframes thought {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.3);
    }
    24% {
      opacity: 1;
      transform: translateY(-4px) scale(1.25);
    }
    48% {
      opacity: 1;
      transform: translateY(2px);
    }
    80%,
    to {
      opacity: 0;
      transform: translateX(calc((5 - var(--i)) * 13px)) scale(0.25);
    }
  }
  @keyframes idea {
    from,
    12% {
      opacity: 0;
      transform: scale(0.25) rotate(-18deg);
    }
    34% {
      opacity: 1;
      transform: scale(1) rotate(6deg);
    }
    50%,
    78% {
      opacity: 1;
      transform: scale(1);
    }
    to {
      opacity: 0;
      transform: translateY(-4px) scale(0.7);
    }
  }
  @keyframes gather {
    from {
      opacity: 0;
      transform: translateX(calc((2 - var(--i)) * 22px)) scale(0.35);
    }
    30% {
      opacity: 1;
      transform: translateY(calc(var(--direction) * 1px)) rotate(calc(var(--direction) * 18deg));
    }
    65% {
      opacity: 1;
      transform: translate(22px, calc(var(--direction) * -1px)) rotate(calc(var(--direction) * -12deg));
    }
    to {
      opacity: 0;
      transform: translateX(66px) scale(0.5);
    }
  }
  @keyframes ignite {
    from {
      opacity: 0;
      transform: translateY(8px) scale(0.4);
    }
    28%,
    64% {
      opacity: 1;
      transform: skewX(calc(var(--direction) * 9deg));
    }
    46% {
      transform: skewX(calc(var(--direction) * -10deg)) scale(0.82);
    }
    to {
      opacity: 0;
      transform: translateY(-8px) scale(0.55);
    }
  }
  @keyframes rise-steam {
    from,
    to {
      opacity: 0;
    }
    from {
      transform: translateY(6px);
    }
    40% {
      opacity: 1;
    }
    to {
      transform: translateY(-5px);
    }
  }
  @keyframes scurry {
    from {
      opacity: 0;
      transform: translateX(-22px);
    }
    18%,
    72% {
      opacity: 1;
    }
    25% {
      transform: translate(11px, calc(var(--direction) * 2px));
    }
    50% {
      transform: translate(44px, calc(var(--direction) * -2px));
    }
    75% {
      transform: translate(77px, calc(var(--direction) * 2px));
    }
    to {
      opacity: 0;
      transform: translateX(110px);
    }
  }
  @keyframes step {
    to {
      transform: translateX(2px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    div {
      display: none;
    }
    span,
    .steam,
    .legs {
      animation: none;
    }
  }
</style>
