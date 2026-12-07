<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { runningAnimation } from "../activity.ts";

  /**
   * A thin progress ring drawn around a small control (e.g. an icon button). `value` is 0–100 and is clamped; without
   * a value the ring shows an indeterminate arc that turns (still under reduced motion).
   */
  let { label, value, class: className }: { label: string; value?: number; class?: ClassValue } = $props();

  const radius = 10;
  const circumference = 2 * Math.PI * radius;
  const percent = $derived(value === undefined ? undefined : Math.min(100, Math.max(0, Math.round(value))));
  const dash = $derived(circumference * ((percent ?? 30) / 100));
</script>

<span
  role="progressbar"
  aria-label={label}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={percent}
  class={["pointer-events-none inline-flex", percent === undefined && "progress-ring-turn", className]}
  {@attach percent === undefined ? runningAnimation : undefined}
>
  <svg viewBox="0 0 24 24" aria-hidden="true" class="size-full -rotate-90">
    <circle cx="12" cy="12" r={radius} fill="none" stroke-width="1.5" class="stroke-brand-500/15" />
    <circle
      cx="12"
      cy="12"
      r={radius}
      fill="none"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-dasharray={`${dash} ${circumference}`}
      class="stroke-brand-600 transition-[stroke-dasharray] duration-(--duration-fast) ease-smooth-out motion-reduce:transition-none dark:stroke-brand-400"
    />
  </svg>
</span>

<style>
  .progress-ring-turn {
    animation: progress-ring-turn calc(var(--duration-very-slow) * 3) linear infinite;
  }
  @keyframes progress-ring-turn {
    to {
      transform: rotate(360deg);
    }
  }
  :global(:where(html:not([data-motion="full"]))) {
    .progress-ring-turn {
      animation: none;
    }
  }
</style>
