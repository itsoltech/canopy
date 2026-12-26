<script lang="ts">
  import { timestampDate, timestampMs } from "@bufbuild/protobuf/wkt";
  import { ui } from "@canopy/contracts";
  import { scheduleHeading } from "@canopy/client-state/schedule-display";
  import { localDay } from "@canopy/client-state/today-plan";
  import { sharesThreads } from "@canopy/domain/computer-presence";
  import { nodeRef, splitId } from "@canopy/domain/computers";
  import type { ClassValue } from "svelte/elements";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ScheduleDialog from "#lib/features/schedules/ScheduleDialog.svelte";
  import { sortSchedules } from "#lib/features/schedules/schedules.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import { formatDateTime, formatTime, isoDateTime } from "#lib/shared/format.ts";
  import { queries, sharedRead } from "#lib/shared/queries.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import TodayList from "./TodayList.svelte";

  let { class: className }: { class?: ClassValue } = $props();
  const overview = useOverview();
  const gateway = useGatewayCapabilities();
  let editing = $state.raw<ui.Schedule>();
  let open = $state(false);

  // The shell invalidates ListSchedules on pushed changes, linked reads and gaps in the stream.
  const schedules = sharedRead("ListSchedules:upcoming", ui.ListSchedulesResponseSchema, "/api/schedules");
  const snapshot = $derived(schedules.snapshot);

  const homes = $derived(
    overview.computers
      .values()
      .filter((computer) => !computer.unavailableReason && sharesThreads(computer))
      .map((computer) => nodeRef(computer.nodeId))
      .toArray()
      .sort()
      .join(","),
  );

  $effect(() => {
    void homes;

    if (overview.computers.size) queries.invalidate(schedules.key);
  });

  const upcoming = $derived.by(() => {
    if (!snapshot.data || snapshot.error) return [];
    const now = clock.now;
    const available = new Set(homes.split(","));

    return sortSchedules(
      snapshot.data.schedules.filter((task) => {
        if (task.status !== "active" || !task.nextRunAt || timestampMs(task.nextRunAt) < now) return false;
        const home = splitId(task.id).node;

        return !home || available.has(home);
      }),
    );
  });

  const empty = $derived(
    snapshot.error
      ? "Canopy couldn’t load scheduled tasks."
      : snapshot.loaded
        ? "No upcoming tasks."
        : "Loading scheduled tasks…",
  );

  function showEditor(task?: ui.Schedule) {
    editing = task;
    open = true;
  }
</script>

{#snippet timing(task: ui.Schedule)}
  {@const at = task.nextRunAt}
  {@const today = at && localDay(timestampDate(at)) === localDay(new Date(clock.now))}
  <time class="inline-flex items-center gap-1 tabular-nums" datetime={isoDateTime(at)}>
    <Icon name="clock" size="sm" />
    {today ? `Today, ${formatTime(at)}` : formatDateTime(at)}
  </time>
{/snippet}

<TodayList section="upcoming" items={upcoming} key={(task) => task.id} {empty} class={className}>
  {#snippet actions()}
    {#if snapshot.error}
      <Button size="sm" variant="text" loading={snapshot.loading} onclick={() => queries.invalidate(schedules.key)}
        >Retry</Button
      >
    {:else if upcoming.length}
      <ButtonLink size="sm" variant="text" href="/settings/schedules">Manage tasks</ButtonLink>
    {:else if snapshot.loaded}
      <Button size="sm" variant="text" onclick={() => showEditor()}>Schedule a task</Button>
    {/if}
  {/snippet}
  {#snippet children(task)}
    {@const title = scheduleHeading(task)}
    {@const thread = overview.threads.get(task.threadId)}
    {@const project = overview.project(task.projectId)?.name}
    <div class="flex min-w-0 items-center gap-2 py-3">
      <div class="grid min-w-0 flex-1 grid-cols-1 gap-0.5">
        <TruncatedText text={title} class="text-base/5 font-medium sm:text-sm/5" />
        <div class="flex flex-wrap items-center gap-x-2 text-sm/5 text-muted sm:text-xs/5">
          {@render timing(task)}
          {#if task.threadId}
            <a
              href="/threads/{encodeURIComponent(task.threadId)}"
              class="min-w-0 rounded underline underline-offset-2 focus-ring hover:no-underline"
            >
              <TruncatedText text={thread?.title || "Open thread"} />
            </a>
          {:else}
            <TruncatedText text={project ? `New thread in ${project}` : "New thread"} />
          {/if}
        </div>
      </div>
      {#if gateway?.supportsMethod("UpdateSchedule")}
        <Button size="sm" variant="ghost" aria-label={`Edit scheduled task “${title}”`} onclick={() => showEditor(task)}
          >Edit</Button
        >
      {/if}
    </div>
  {/snippet}
</TodayList>

<ScheduleDialog
  bind:open
  schedule={editing}
  threads={[...overview.threads.values()]}
  oncreated={() => queries.invalidate(schedules.key)}
/>
