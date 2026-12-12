<script lang="ts">
  import type { Viewer } from "./viewer.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let { viewer }: { viewer: Pick<Viewer, "zoom" | "reset"> | undefined } = $props();
</script>

<div class="flex shrink-0 items-center gap-1 pointer-coarse:gap-3">
  <IconButton size="sm" label="Zoom out" icon="minus" onclick={() => viewer?.zoom(-1)} />
  <IconButton size="sm" label="Zoom in" icon="plus" onclick={() => viewer?.zoom(1)} />
  <IconButton size="sm" label="Reset view" icon="arrow-uturn-left" onclick={() => viewer?.reset()} />
</div>
