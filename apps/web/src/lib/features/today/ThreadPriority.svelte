<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSub from "#lib/shared/ui/MenuSub.svelte";
  import { todayPlan } from "./plan.svelte.ts";
  import { addPriority, priorityAvailable } from "./priorities.ts";
  import PriorityActions from "./PriorityActions.svelte";

  let { id }: { id: string } = $props();
  const overview = useOverview();
  const today = $derived(todayPlan.today.some((entry) => entry.id === id));
  const later = $derived(todayPlan.later.find((entry) => entry.id === id));
</script>

{#if todayPlan.scope}
  {#if today || later}
    <MenuSub
      label={today
        ? "Manage today’s priority"
        : later?.day === todayPlan.next
          ? "Manage tomorrow’s priority"
          : "Manage priority"}
      icon="calendar-days"
    >
      <PriorityActions {id} />
    </MenuSub>
  {:else if priorityAvailable(overview, overview.threads.get(id))}
    <MenuItem icon="calendar-days" onselect={() => addPriority(overview, id)}>Add to today</MenuItem>
  {/if}
{/if}
