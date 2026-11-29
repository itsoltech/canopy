<script lang="ts">
  import type { Snippet } from "svelte";

  let { compact, children }: { compact: boolean; children?: Snippet | undefined } = $props();
</script>

<div
  class={[
    "flex size-8 shrink-0 items-center justify-center self-start sm:size-7",
    !compact && "min-h-(--settings-control-height) min-w-(--settings-target)",
  ]}
>
  {@render children?.()}
</div>
