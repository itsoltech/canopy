<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { dotTones, type Tone } from "./tone.ts";
  import { runningAnimation } from "../activity.ts";

  /** 6px status dot; `active` adds a soft pulse (off with reduced motion). Pair with text. */
  let {
    tone,
    active = false,
    pulse = false,
    class: className,
  }: { tone: Tone; active?: boolean; pulse?: boolean; class?: ClassValue } = $props();
</script>

<span
  class={["relative inline-flex size-1.5 shrink-0", pulse && "t-pulse", className]}
  aria-hidden="true"
  {@attach active || pulse ? runningAnimation : undefined}
>
  {#if active}<span class="absolute inset-0 inline-flex size-1.5 opacity-75 motion-safe:animate-ping"
      ><svg viewBox="0 0 6 6" class={["size-full", dotTones[tone]]}><circle cx="3" cy="3" r="3" /></svg></span
    >{/if}
  <svg viewBox="0 0 6 6" class={["size-1.5", dotTones[tone]]}><circle cx="3" cy="3" r="3" /></svg>
</span>
