<script lang="ts">
  import type { AgentPreviewTarget } from "@canopy/contracts";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import type { ClassValue } from "svelte/elements";

  let {
    targets,
    targetId,
    enabled,
    onselect,
    class: className,
  }: {
    targets: AgentPreviewTarget[];
    targetId: string;
    enabled: boolean;
    onselect: (target: AgentPreviewTarget) => void;
    class?: ClassValue;
  } = $props();
</script>

{#if targets.length > 1}
  <DropdownMenu label="Browser tabs" placement="bottom-end" class={className}>
    {#snippet trigger(props)}
      <button
        type="button"
        class="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-zinc-600 tabular-nums focus-ring not-disabled:hover:bg-zinc-950/5 disabled:opacity-50 aria-expanded:bg-zinc-950/5 sm:h-7 dark:text-zinc-400 dark:not-disabled:hover:bg-white/10 dark:aria-expanded:bg-white/10"
        aria-label={`Browser tabs: ${targets.length} open`}
        disabled={!enabled}
        {...props}
        {@attach tooltip(`${targets.length} tabs open`)}
      >
        <Icon name="queue-list" />{targets.length}
        <TouchTarget />
      </button>
    {/snippet}
    {#each targets as target (target.id)}
      <MenuItem current={target.id === targetId} onselect={() => onselect(target)}>{target.label}</MenuItem>
    {/each}
  </DropdownMenu>
{/if}
