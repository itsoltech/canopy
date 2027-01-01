<script lang="ts">
  import { ui } from "@canopy/contracts";
  import type { JsonValue } from "@canopy/domain";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { listSchedules } from "./api.ts";
  import ScheduleDialog from "./ScheduleDialog.svelte";
  import ScheduleRow from "./ScheduleRow.svelte";
  import { isFinished, sortSchedules, upsertSchedule } from "./schedules.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import { decode } from "#lib/shared/wire.ts";

  /** Both routes seed the list from their load. The overview keeps it current while this panel is open. */
  let {
    schedules: initial,
    secondary = false,
    creating = $bindable(false),
    class: className,
  }: { schedules: JsonValue; secondary?: boolean; creating?: boolean; class?: ClassValue } = $props();

  const overview = useOverview();
  const settings = useSettings();

  let schedules = $state.raw(untrack(() => decode(ui.ListSchedulesResponseSchema, initial).schedules));
  const upsert = (schedule: ui.Schedule) => (schedules = upsertSchedule(schedules, schedule));

  function refresh() {
    void listSchedules({ includeFinished: true }).then(
      (list) => (schedules = list),
      () => undefined,
    );
  }

  $effect(() =>
    overview.subscribe((update) => {
      if (update.change.case === "schedule") upsert(update.change.value);

      if (
        update.change.case === "computer" ||
        update.change.case === "computerRemoved" ||
        (update.change.case === "linkedReadCompleted" && update.change.value === "ListSchedules")
      )
        refresh();
    }),
  );

  $effect(() => {
    if (overview.resyncs > 0) refresh();
  });

  let view = $state("upcoming");
  const upcoming = $derived(sortSchedules(schedules.filter((s) => !isFinished(s))));
  const finished = $derived(sortSchedules(schedules.filter(isFinished)));
  const shown = $derived(view === "upcoming" ? upcoming : finished);

  const threads = $derived([...overview.threads.values()].sort((a, b) => a.title.localeCompare(b.title)));
  const taskDescription = "Send one message to an agent, once or on repeat.";
</script>

<div class={["grid min-w-0 grid-cols-1 gap-4", className]}>
  <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-1">
    <h2 class="text-base/7 font-semibold text-zinc-950 dark:text-white">Scheduled tasks</h2>
    <Button variant={secondary ? "secondary" : "primary"} size="sm" icon="plus" onclick={() => (creating = true)}
      >New task</Button
    >
    {#if settings.tipsEnabled && upcoming.length}
      <p class="col-span-2 text-base/6 text-pretty text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
        {taskDescription}
      </p>
    {/if}
  </div>

  <SegmentedChoice
    label="Show scheduled tasks"
    bind:value={view}
    options={[
      { value: "upcoming", label: `Upcoming ${upcoming.length}` },
      { value: "finished", label: `Finished ${finished.length}` },
    ]}
  />

  {#if shown.length > 0}
    <SettingsGroup>
      <ul role="list" class="divide-y divide-zinc-950/5 dark:divide-white/8">
        {#each shown as schedule (schedule.id)}
          <li><ScheduleRow {schedule} onchange={upsert} /></li>
        {/each}
      </ul>
    </SettingsGroup>
  {:else}
    <EmptyState
      icon="clock"
      title={view === "upcoming" ? "Nothing scheduled" : "No finished tasks"}
      description={settings.tipsEnabled
        ? view === "upcoming"
          ? taskDescription
          : "Completed and cancelled tasks appear here."
        : undefined}
    />
  {/if}
</div>

<ScheduleDialog bind:open={creating} {threads} oncreated={upsert} />
