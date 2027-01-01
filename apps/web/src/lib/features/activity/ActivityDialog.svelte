<script lang="ts">
  import { ui } from "@canopy/contracts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import ActivityCalendar from "./ActivityCalendar.svelte";
  import ShareActivity from "./ShareActivity.svelte";
  import {
    activityCalendar,
    activityDate,
    activityDuration,
    activityNumber,
    metrics,
    type Metric,
  } from "@canopy/client-state/owner-activity";

  let { closeMenu }: { closeMenu: () => void } = $props();
  let open = $state(false);
  let report = $state.raw<ui.GetOwnerActivityResponse>();
  let metric = $state<Metric>("turns");
  let selected = $state(0);
  let failed = $state(false);
  let retry: (() => void) | undefined;
  const activeDay = $derived(report?.days[selected]);
  const calendar = $derived(activityCalendar(report?.days ?? [], metric));
  const metricLabel = $derived(metrics.find(({ key }) => key === metric)?.label ?? "");

  export function show() {
    closeMenu();
    open = true;
  }

  async function load(signal: AbortSignal) {
    report = undefined;
    failed = false;

    try {
      const body = await requestJson("GET", "/api/owner-activity", undefined, 40_000, signal);

      if (signal.aborted) return;
      report = decode(ui.GetOwnerActivityResponseSchema, body);
      selected = Math.max(report.days.length - 1, 0);
    } catch {
      if (!signal.aborted) failed = true;
    }
  }

  $effect(() => {
    if (!open) return;
    const controller = new AbortController();
    retry = () => void load(controller.signal);
    retry();

    return () => controller.abort();
  });
</script>

<Dialog bind:open title="Activity" description="Last 365 days · UTC" size="output">
  {#if report}
    <div class="grid grid-cols-1 gap-4">
      <div class="grid grid-cols-3 gap-2 sm:grid-cols-5" role="group" aria-label="Calendar metric">
        {#each metrics as { key, label } (key)}
          <button
            type="button"
            class="grid min-w-0 justify-items-start gap-1 rounded-xl border border-divider px-3 py-2.5 text-left focus-ring hover:bg-zinc-500/10 aria-pressed:border-emerald-700/50 aria-pressed:bg-emerald-500/10 aria-pressed:inset-ring aria-pressed:inset-ring-emerald-700/20 dark:aria-pressed:border-emerald-400/50 dark:aria-pressed:inset-ring-emerald-400/20"
            aria-pressed={metric === key}
            onclick={() => (metric = key)}
          >
            <span class="max-w-full text-xs/5 text-zinc-600 dark:text-zinc-400">{label}</span>
            <span class="max-w-full text-xl leading-tight font-semibold tabular-nums">
              {activityNumber.format(report.totals?.[key] ?? 0n)}
            </span>
          </button>
        {/each}
      </div>
      <ActivityCalendar {calendar} {metricLabel} {selected} onselect={(index) => (selected = index)} />
      {#if activeDay}
        <section
          class="grid gap-2 rounded-xl border border-divider p-3 sm:px-4"
          aria-label="Selected day"
          aria-live="polite"
        >
          <h3 class="text-sm/5 font-semibold">{activityDate(activeDay.day)}</h3>
          <dl class="grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-5">
            {#each metrics as { key, label } (key)}
              <div>
                <dt class="text-xs/5 text-zinc-600 dark:text-zinc-400">{label}</dt>
                <dd class="text-sm/5 font-medium tabular-nums">
                  {activityNumber.format(activeDay.counts?.[key] ?? 0n)}
                </dd>
              </div>
            {/each}
          </dl>
        </section>
      {/if}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <dl class="flex flex-wrap gap-x-5 gap-y-1 text-sm/5">
          <div class="flex items-baseline gap-1.5">
            <dt class="text-zinc-600 dark:text-zinc-400">Active days</dt>
            <dd class="font-semibold tabular-nums">{activityNumber.format(calendar.activeDays)}</dd>
          </div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-zinc-600 dark:text-zinc-400">Longest streak</dt>
            <dd class="font-semibold tabular-nums">{activityDuration.format(calendar.longestStreak)}</dd>
          </div>
        </dl>
        <ShareActivity {report} {calendar} {metric} />
      </div>
      {#if (report.days[0]?.day ?? "") < report.trackingSince}
        <p class="text-xs/5 text-zinc-600 dark:text-zinc-400">
          History before {activityDate(report.trackingSince)} may be incomplete.
        </p>
      {/if}
    </div>
  {:else if failed}
    <Alert tone="error" title="Could not load activity">
      Check your connection.
      {#snippet actions()}<Button size="sm" onclick={() => retry?.()}>Try again</Button>{/snippet}
    </Alert>
  {:else}
    <p role="status" class="flex items-center justify-center gap-2 py-16 text-sm/6 text-zinc-600 dark:text-zinc-400">
      <Spinner />Loading activity…
    </p>
  {/if}
</Dialog>
