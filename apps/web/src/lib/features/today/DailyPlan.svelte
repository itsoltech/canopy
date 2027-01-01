<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { maxTarget, type PlanEntry } from "@canopy/client-state/today-plan";
  import { formatDateTime } from "#lib/shared/ui/date-time.ts";
  import { reorder } from "#lib/shared/ui/motion.ts";
  import StepperButtons from "#lib/shared/ui/StepperButtons.svelte";
  import { todayPlan } from "./plan.svelte.ts";
  import { planStorageError } from "./priorities.ts";
  import PriorityRow from "./PriorityRow.svelte";

  let {
    currentThreadId,
    sidebar = false,
    status,
    class: className,
  }: { currentThreadId?: string | undefined; sidebar?: boolean; status?: string; class?: ClassValue } = $props();

  const future = $derived(Map.groupBy(todayPlan.later, (entry) => entry.day));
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

<div class={className}>
  <div
    class="sidebar-row-padding flex flex-wrap items-center justify-between gap-1 text-sm text-muted sm:text-xs pointer-coarse:min-h-12"
  >
    <span class={["tabular-nums", status && "flex min-w-0 flex-1 flex-wrap items-center gap-x-2"]} role="status">
      <span>Daily target {todayPlan.limit}</span>
      {#if status}<span class="font-medium text-violet-700 dark:text-violet-400">{status}</span>{/if}
    </span>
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
    <p class="sidebar-row-padding py-1 text-base/6 text-pretty text-muted sm:text-sm/5">
      {sidebar ? "Choose “Add to today” in a thread’s menu." : "No priorities for today."}
    </p>
  {/if}
  {#each future as [day, entries] (day)}
    {@const label = day === todayPlan.next ? "Tomorrow" : formatDateTime(day, "date")}
    <h3 class="sidebar-row-padding pt-2 pb-1 text-sm font-medium text-muted sm:text-xs">{label}</h3>
    {@render priorities(entries, label)}
  {/each}
</div>
