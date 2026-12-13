<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { todayPlan } from "#lib/features/today/plan.svelte.ts";
  import { formatDateTime } from "#lib/shared/ui/date-time.ts";
  import { maxTarget, type PlanEntry } from "@canopy/client-state/today-plan";
  import { planStorageError, remaining } from "#lib/features/today/priorities.ts";
  import PriorityRow from "#lib/features/today/PriorityRow.svelte";
  import { reorder } from "#lib/shared/ui/motion.ts";
  import StepperButtons from "#lib/shared/ui/StepperButtons.svelte";
  import SidebarThreadDisclosure from "./SidebarThreadDisclosure.svelte";

  let { currentThreadId, class: className }: { currentThreadId?: string | undefined; class?: ClassValue } = $props();
  const overview = useOverview();
  const count = $derived(remaining(overview));
  const over = $derived(count > todayPlan.limit);
  const hasEntries = $derived(todayPlan.today.length + todayPlan.later.length > 0);
  const future = $derived(Map.groupBy(todayPlan.later, (entry) => entry.day));
  let expanded = $derived(hasEntries);
  const heading = $derived(over ? `Today (${count - todayPlan.limit} over target)` : `Today (${count} open)`);
</script>

{#snippet priorities(entries: readonly PlanEntry[], label: string)}
  <ol role="list" aria-label="{label}’s priorities" class="grid min-w-0 grid-cols-1 gap-0.5">
    {#each entries as entry (entry.id)}
      <li animate:reorder>
        <PriorityRow {entry} current={currentThreadId === entry.id} />
      </li>
    {/each}
  </ol>
{/snippet}

{#if todayPlan.scope}
  {#key todayPlan.scope}
    <section aria-label="Daily plan" class={className}>
      <SidebarThreadDisclosure label={heading} {expanded} ontoggle={() => (expanded = !expanded)}>
        <div
          class="sidebar-row-padding flex flex-wrap items-center justify-between gap-1 text-sm text-muted sm:text-xs pointer-coarse:min-h-12"
        >
          <span class="tabular-nums" role="status">Daily target {todayPlan.limit}</span>
          <StepperButtons
            label="daily target"
            decreaseDisabled={todayPlan.limit <= 1}
            increaseDisabled={todayPlan.limit >= maxTarget}
            decrease={() => todayPlan.setLimit(todayPlan.limit - 1)}
            increase={() => todayPlan.setLimit(todayPlan.limit + 1)}
          />
        </div>
        {#if todayPlan.unsaved}
          <p role="alert" class="sidebar-row-padding py-1 text-sm/5 text-pretty">
            {planStorageError}
          </p>
        {/if}
        {#if todayPlan.today.length}
          {@render priorities(todayPlan.today, "Today")}
        {:else}
          <p class="sidebar-row-padding py-1 text-sm/5 text-pretty text-muted">
            To list your priorities here, choose “Add to today” in a thread’s menu.
          </p>
        {/if}
        {#each future as [day, entries] (day)}
          {@const label = day === todayPlan.next ? "Tomorrow" : formatDateTime(day, "date")}
          <h3 class="sidebar-row-padding pt-2 pb-1 text-sm font-medium text-muted sm:text-xs">{label}</h3>
          {@render priorities(entries, label)}
        {/each}
      </SidebarThreadDisclosure>
    </section>
  {/key}
{/if}
