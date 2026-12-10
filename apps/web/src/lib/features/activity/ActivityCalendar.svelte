<script lang="ts">
  import { tick } from "svelte";
  import { activityDate, activityNumber, type ActivityCalendar } from "@canopy/client-state/owner-activity";

  let {
    calendar,
    metricLabel,
    selected,
    onselect,
  }: {
    calendar: ActivityCalendar;
    metricLabel: string;
    selected: number;
    onselect: (index: number) => void;
  } = $props();

  let scroller = $state<HTMLDivElement>();
  const weekdays = ["Mon", "Wed", "Fri"];

  const steps = new Map([
    ["ArrowLeft", -7],
    ["ArrowRight", 7],
    ["ArrowUp", -1],
    ["ArrowDown", 1],
  ]);

  $effect(() => {
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;
  });

  async function navigate(event: KeyboardEvent, index: number) {
    const last = calendar.cells.length - 1;
    const step = steps.get(event.key);

    if (step === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next = step === undefined ? (event.key === "Home" ? 0 : last) : Math.min(last, Math.max(0, index + step));
    onselect(next);
    await tick();
    scroller?.querySelector<HTMLButtonElement>(`[data-day-index="${next}"]`)?.focus();
  }
</script>

<div class="activity-colors min-w-0 rounded-xl border border-divider">
  <div bind:this={scroller} class="overflow-x-auto overscroll-x-contain pt-3 pr-3 pb-2 sm:pr-4">
    <div class="calendar" role="group" aria-label="{metricLabel} per day" style:--weeks={calendar.weeks}>
      {#each calendar.months as month (month.week)}
        <span class="month" aria-hidden="true" style:grid-column={month.week + 2}>{month.label}</span>
      {/each}
      <div class="weekdays" aria-hidden="true">
        {#each weekdays as weekday, index (weekday)}
          <span style:grid-row={index * 2 + 2}>{weekday}</span>
        {/each}
      </div>
      {#each calendar.cells as cell, index (cell.day.day)}
        {@const description = `${activityDate(cell.day.day)} · ${metricLabel} ${activityNumber.format(cell.count)}`}
        <button
          type="button"
          class="day focus-ring"
          data-level={cell.level}
          data-day-index={index}
          style:grid-column={cell.week + 2}
          style:grid-row={cell.weekday + 2}
          tabindex={index === selected ? 0 : -1}
          aria-pressed={index === selected}
          aria-label={description}
          title={description}
          onclick={() => onselect(index)}
          onkeydown={(event) => void navigate(event, index)}
        ></button>
      {/each}
    </div>
  </div>
  <div
    class="flex items-center justify-between gap-3 px-3 pt-1.5 pb-3 text-xs/5 text-zinc-600 sm:px-4 dark:text-zinc-400"
  >
    <span>Select a day</span>
    <div class="flex shrink-0 items-center gap-1" aria-label="Intensity from less to more">
      <span class="mr-1">Less</span>
      {#each [0, 1, 2, 3, 4] as level (level)}
        <span class="swatch" data-level={level} aria-hidden="true"></span>
      {/each}
      <span class="ml-1">More</span>
    </div>
  </div>
</div>

<style>
  .activity-colors {
    --activity-0: light-dark(#e9eeeb, #272f2b);
    --activity-1: light-dark(#b6dfc6, #204334);
    --activity-2: light-dark(#78c49b, #276748);
    --activity-3: light-dark(#39956b, #359665);
    --activity-4: light-dark(#1d6e4a, #64c690);
  }
  .calendar {
    display: grid;
    grid-template-columns: 2.75rem repeat(var(--weeks), minmax(0.7rem, 1fr));
    gap: 0.175rem;
    width: max(100%, calc(2.75rem + var(--weeks) * 0.875rem));
    align-items: center;
  }
  .month,
  .weekdays {
    color: light-dark(var(--color-zinc-600), var(--color-zinc-400));
    font-size: 0.75rem;
    line-height: 1.1;
  }
  .month {
    grid-row: 1;
    padding-bottom: 0.25rem;
    white-space: nowrap;
  }
  .weekdays {
    grid-column: 1;
    grid-row: 1 / 9;
    align-self: stretch;
    position: sticky;
    left: 0;
    z-index: 1;
    display: grid;
    grid-template-rows: subgrid;
    align-items: center;
    padding-left: 0.75rem;
    background: var(--color-surface);
  }
  .day,
  .swatch {
    border-radius: 0.15rem;
    aspect-ratio: 1;
    background: var(--activity-0);
  }
  .day {
    width: 100%;
  }
  .swatch {
    width: 0.65rem;
  }
  [data-level="1"] {
    background: var(--activity-1);
  }
  [data-level="2"] {
    background: var(--activity-2);
  }
  [data-level="3"] {
    background: var(--activity-3);
  }
  [data-level="4"] {
    background: var(--activity-4);
  }
  .day:hover,
  .day[aria-pressed="true"] {
    box-shadow: inset 0 0 0 1px currentColor;
  }
</style>
