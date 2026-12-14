<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let { id, standby, class: className }: { id: string; standby: boolean; class?: ClassValue } = $props();
</script>

<p
  {id}
  role="status"
  class={["flex items-start gap-2 text-sm/5 text-pretty text-amber-800 dark:text-amber-200", className]}
>
  <span class="flex h-lh shrink-0 items-center"><Icon name="exclamation-triangle" tone="inherit" /></span>
  {standby
    ? "Saving can start standby workers immediately and incur charges."
    : "Saving can start workers and incur charges."}
</p>
