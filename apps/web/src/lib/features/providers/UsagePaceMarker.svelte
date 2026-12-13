<script lang="ts">
  import type { ClassValue } from "svelte/elements";

  let { expectedLeft, class: className }: { expectedLeft: number; class?: ClassValue } = $props();
</script>

<span
  aria-hidden="true"
  class={["pointer-events-none absolute top-1/2 h-3 w-px -translate-y-1/2 bg-zinc-700 dark:bg-zinc-200", className]}
  style:left={`min(${expectedLeft}%, 100% - 1px)`}
></span>
