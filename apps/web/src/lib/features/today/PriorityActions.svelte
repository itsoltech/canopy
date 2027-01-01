<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { todayPlan } from "./plan.svelte.ts";
  import { addPriority, priorityAvailable } from "./priorities.ts";

  let { id }: { id: string } = $props();
  const overview = useOverview();
  const later = $derived(todayPlan.later.find((row) => row.id === id));
  const entries = $derived(later ? todayPlan.later.filter((row) => row.day === later?.day) : todayPlan.today);
  const index = $derived(entries.findIndex((entry) => entry.id === id));
  const entry = $derived(entries[index]);
  const available = $derived(priorityAvailable(overview, overview.threads.get(id)));
</script>

{#if entry}
  {#if later}
    <MenuItem icon="calendar-days" disabled={!available} onselect={() => addPriority(overview, id)}
      >Move to today</MenuItem
    >
  {:else}
    <MenuItem
      icon={entry.done ? "arrow-uturn-left" : "check-circle"}
      onselect={() => todayPlan.setDone(id, !entry?.done)}
    >
      {entry.done ? "Mark as unfinished" : "Mark as done"}
    </MenuItem>
    <MenuItem icon="calendar-days" disabled={!available} onselect={() => todayPlan.defer(id)}>Move to tomorrow</MenuItem
    >
  {/if}
  {#if entries.length > 1}
    <MenuItem icon="arrow-up" disabled={index === 0} onselect={() => todayPlan.move(id, -1)}>Move up</MenuItem>
    <MenuItem icon="arrow-down" disabled={index === entries.length - 1} onselect={() => todayPlan.move(id, 1)}
      >Move down</MenuItem
    >
  {/if}
  <MenuItem icon="x-mark" onselect={() => todayPlan.remove(id)}>Remove from plan</MenuItem>
{/if}
