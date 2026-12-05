<script lang="ts">
  import type { ui } from "@canopy/contracts";

  let { finding }: { finding: ui.BotFinishFinding } = $props();
</script>

<aside class="grid gap-1 border-s-2 border-amber-500 ps-3 text-sm/5 wrap-anywhere">
  <h4 class="font-semibold">Finish check</h4>
  {#if finding.requirement}<p class="text-muted">{finding.requirement}</p>{/if}
  <p>{finding.gap}</p>
</aside>
