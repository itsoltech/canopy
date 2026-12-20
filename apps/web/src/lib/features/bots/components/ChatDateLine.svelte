<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import { dateLineLabel, fullDateLabel, timeLabel } from "../chat-timeline.ts";

  /** Show the date once, and only the time when returning from a long pause on the same day. */
  let { at, afterPause = false, class: className }: { at: Date; afterPause?: boolean; class?: ClassValue } = $props();
</script>

<p class={["text-center text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400", className]}>
  <time datetime={at.toISOString()} title={fullDateLabel(at)}
    >{afterPause ? timeLabel(at) : dateLineLabel(at, clock.now)}</time
  >
</p>
