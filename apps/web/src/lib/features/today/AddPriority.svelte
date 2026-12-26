<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { activityOf, byActivity } from "@canopy/domain/thread-activity";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { formatDateTime } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import { todayPlan } from "./plan.svelte.ts";
  import { addPriority, priorityAvailable } from "./priorities.ts";

  let { class: className }: { class?: ClassValue } = $props();
  const overview = useOverview();
  let open = $state(false);

  const items = $derived.by(() => {
    if (!open) return [];
    const planned = new Set([...todayPlan.today, ...todayPlan.later].map((entry) => entry.id));
    const projects = new Map(overview.projects.map(({ id, name }) => [id, name]));

    return [...overview.threads.values()]
      .filter((thread) => !planned.has(thread.id) && priorityAvailable(overview, thread))
      .sort(byActivity)
      .map((thread) => ({
        id: thread.id,
        title: thread.title || "Untitled thread",
        project: projects.get(thread.projectId) || "No project",
        at: activityOf(thread),
      }));
  });
</script>

<SearchPicker
  {items}
  virtual
  bind:open
  label="Add a thread to today"
  searchLabel="Search threads and projects"
  placeholder="Search threads and projects"
  placement="bottom-end"
  key={(item) => item.id}
  text={(item) => item.title + " " + item.project}
  onselect={(item) => addPriority(overview, item.id)}
>
  {#snippet trigger(props)}
    <Button {...props} class={className} size="sm" variant="text">Add priority</Button>
  {/snippet}
  {#snippet option(item, state)}
    <PickerRow
      title={item.title}
      detail={[item.project, formatDateTime(item.at)].filter(Boolean).join(" · ")}
      selected={state.selected}
    />
  {/snippet}
  {#snippet empty(query)}{query ? "No matching threads" : "No other threads to add"}{/snippet}
</SearchPicker>
