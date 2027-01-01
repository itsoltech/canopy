<script lang="ts">
  import type { ClassValue } from "svelte/elements";

  let { class: className }: { class?: ClassValue } = $props();
</script>

<div class={["grid gap-1 text-sm/5 text-pretty text-muted", className]}>
  <p class="font-medium text-ink">No hourly estimate</p>
  <p>Budgets can’t limit worker costs until you set an hourly rate above 0.</p>
</div>
