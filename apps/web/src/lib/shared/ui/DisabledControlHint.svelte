<script lang="ts">
  import type { Snippet } from "svelte";
  import { tooltip } from "./tooltip.ts";

  /** Disabled native buttons cannot receive focus; their wrapper exposes the reason to keyboard and touch. */
  let {
    reason,
    label = "Sending unavailable",
    children,
  }: { reason?: string | undefined; label?: string; children: Snippet } = $props();
</script>

<span class={reason ? "relative flex" : "contents"}>
  <span class={reason ? "pointer-events-none flex" : "contents"} aria-hidden={reason ? true : undefined}
    >{@render children()}</span
  >
  {#if reason}
    <span
      role="button"
      tabindex="0"
      aria-disabled="true"
      aria-label={label}
      class="absolute inset-0 rounded-full focus-ring"
      {@attach tooltip(reason, { touch: "tap" })}
    ></span>
  {/if}
</span>
