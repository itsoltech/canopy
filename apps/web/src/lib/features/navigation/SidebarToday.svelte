<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import DailyPlan from "#lib/features/today/DailyPlan.svelte";
  import { todayPlan } from "#lib/features/today/plan.svelte.ts";
  import { priorityCount } from "#lib/features/today/priorities.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import SidebarThreadDisclosure from "./SidebarThreadDisclosure.svelte";

  let { currentThreadId, class: className }: { currentThreadId?: string | undefined; class?: ClassValue } = $props();
  const overview = useOverview();
  const hasEntries = $derived(todayPlan.today.length + todayPlan.later.length > 0);
  let expanded = $derived(hasEntries);
  const heading = $derived(`Today (${priorityCount(overview)})`);
</script>

{#if todayPlan.scope}
  {#key todayPlan.scope}
    <section aria-label="Daily plan" class={className}>
      <SidebarThreadDisclosure label={heading} {expanded} ontoggle={() => (expanded = !expanded)}>
        <DailyPlan sidebar {currentThreadId} />
        <div class="sidebar-row-padding">
          <ButtonLink href="/today" variant="text" size="sm">Open Today</ButtonLink>
        </div>
      </SidebarThreadDisclosure>
    </section>
  {/key}
{/if}
