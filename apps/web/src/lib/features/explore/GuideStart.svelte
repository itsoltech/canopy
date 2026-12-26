<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import GrowIn from "#lib/shared/ui/GrowIn.svelte";
  import type { ExploreTask } from "./catalog.ts";
  import { useGuide } from "./Guide.svelte";
  import GuideHint from "./GuideHint.svelte";
  import TipMenu from "./TipMenu.svelte";

  let { task, message, class: className }: { task: ExploreTask; message?: string; class?: ClassValue } = $props();
  const guide = useGuide();
  const id = $props.id();
  const active = $derived(guide.task?.id === task.id);

  function toggle() {
    if (active) guide.select(undefined);
    else guide.select(task.destination ? task : { ...task, message: message ?? task.message });
  }
</script>

<div class={["min-w-0", className]}>
  <div data-guide-options class="flex items-center gap-2 pointer-coarse:gap-4">
    <Button size="sm" variant="text" aria-expanded={active} aria-controls={id} onclick={toggle}>
      {active ? "End guide" : "Show me how"}
    </Button>
    {#if !active || guide.start}<TipMenu />{/if}
  </div>
  <div {id}>
    {#if active && guide.start}
      <GrowIn class="pt-1">
        <GuideHint inline hint={guide.start} onend={() => guide.select(undefined)} />
      </GrowIn>
    {/if}
  </div>
</div>
