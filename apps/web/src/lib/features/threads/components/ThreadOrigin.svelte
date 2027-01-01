<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let { sourceId, compact = false }: { sourceId: string; compact?: boolean } = $props();

  const overview = useOverview();
  const source = $derived(overview.threads.get(sourceId));
  const label = $derived(source?.title ? `Started by “${source.title}”` : "Started by another thread");
</script>

{#if compact}
  <span class="flex shrink-0" title={label}><Icon name="arrow-turn-up-right" {label} class="size-3.5" /></span>
{:else}
  <p class="flex min-w-0 items-start gap-2">
    <Icon name="arrow-turn-up-right" class="h-lh shrink-0" />
    <span class="line-clamp-2 min-w-0 wrap-anywhere" title={label}>{label}</span>
  </p>
{/if}
