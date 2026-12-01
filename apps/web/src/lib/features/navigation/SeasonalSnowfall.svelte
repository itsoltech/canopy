<script lang="ts">
  // One layer spans the sidebar and thread, so flakes share a phase across both panes.
  const flakes = Array.from({ length: 42 }, (_, index) => ({
    left: `${((index * 73 + 19) % 997) / 10}%`,
    delay: `${-((index * 1.73) % 21)}s`,
    duration: `${15 + ((index * 7) % 11)}s`,
    size: `${index % 9 === 0 ? 3 : index % 3 === 0 ? 2 : 1.5}px`,
    rest: `${(index * 131) % 100}%`,
  }));
</script>

<div
  class="seasonal-snowfall pointer-events-none absolute inset-x-0 top-0 bottom-12 z-10 overflow-hidden forced-colors:hidden"
  aria-hidden="true"
>
  {#each flakes as flake}
    <i
      class="flake absolute -top-2 rounded-full"
      style:left={flake.left}
      style:--flake-delay={flake.delay}
      style:--flake-duration={flake.duration}
      style:--flake-rest={flake.rest}
      style:width={flake.size}
      style:height={flake.size}
    ></i>
  {/each}
</div>

<style>
  .flake {
    background: light-dark(#6f8e9b, #dceaf0);
    opacity: 0.3;
    animation: fall var(--flake-duration) linear var(--flake-delay) infinite;
  }

  .flake:nth-child(4n) {
    opacity: 0.5;
  }

  @keyframes fall {
    to {
      translate: 24px calc(100dvh + 16px);
    }
  }

  :global(html:not([data-motion="full"])) .flake {
    animation: none;
    top: var(--flake-rest);
  }
</style>
