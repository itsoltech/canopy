<script lang="ts">
  import { HARNESSES, HARNESS_NAMES } from "@canopy/domain/harnesses";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import UsageTotals from "./UsageTotals.svelte";
  import UsageChart from "./UsageChart.svelte";
  import UsageBreakdown from "./UsageBreakdown.svelte";
  import UsageActivityBreakdown from "./UsageActivityBreakdown.svelte";
  import UsageSources from "./UsageSources.svelte";
  import UsageProviderMark from "./UsageProviderMark.svelte";
  import SpeedIcon from "#lib/features/models/SpeedIcon.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { loadUsage, subscribeUsageRefresh } from "./api.ts";
  import { usageActivities, type UsageData, type UsageView } from "./format.ts";
  import type { SelectOption } from "#lib/shared/ui/listbox.ts";
  import "#lib/features/settings/density.css";

  let { open = $bindable(false) }: { open?: boolean } = $props();
  let view = $state("cost");
  let group = $state("workers");
  let days = $state("30");
  let provider = $state("");
  let computerId = $state("");
  let speed = $state("");
  let activity = $state("");
  let report = $state.raw<{ data: UsageData; activityKind: string }>();
  let computers = $state<UsageData["computers"]>([]);
  let speeds = $state<UsageData["speeds"]>([]);
  let supportsActivityBreakdown = $state(false);
  let hasAdvisorUsage = $state(false);
  let availableBots = $state.raw<{ scope: string; options: SelectOption[] }>();
  let selectedBot = $state.raw<SelectOption>();
  let loading = $state(false);
  let failed = $state(false);
  let refreshUsage: (() => void) | undefined;
  const selectedView = $derived<UsageView>(view === "tokens" ? "tokens" : "cost");
  const botId = $derived(activity.startsWith("bot:") ? activity.slice(4) : "");
  const activityKind = $derived(botId ? "bot" : activity);
  const botScope = $derived(JSON.stringify([days, provider, computerId, speed]));

  const computerOptions = $derived([
    { value: "", label: "All gateways" },
    ...computers.map((computer) => ({ value: computer.id, label: computer.name })),
  ]);

  const speedOptions = $derived([
    { value: "", label: "All speeds" },
    ...speeds.map((row) => ({ value: `tier:${row.key}`, label: row.label })),
  ]);

  const activityOptions = $derived.by(() => {
    const bots = availableBots?.scope === botScope ? availableBots.options : [];
    const activities = usageActivities.filter((option) => option.value !== "advisor" || hasAdvisorUsage);
    const options = [{ value: "", label: "All activity" }, ...activities, ...bots];

    if (selectedBot && !bots.some((option) => option.value === selectedBot?.value)) options.push(selectedBot);

    return options;
  });

  function selectActivity(value: string) {
    selectedBot = value.startsWith("bot:") ? activityOptions.find((option) => option.value === value) : undefined;
    activity = value;
  }

  $effect(() => {
    if (!open) return;
    const controller = new AbortController();

    const filters = {
      days,
      provider,
      computerId,
      requestedServiceTier: speed ? speed.slice(5) : undefined,
      activityKind,
      botId,
    };

    const scope = botScope;
    let pending = false;
    let received = false;
    let reportFailure = false;
    loading = true;
    failed = false;

    async function refresh(manual = false) {
      reportFailure ||= manual;

      if (pending) return;
      pending = true;

      if (manual && !received) loading = true;

      try {
        const result = await loadUsage(filters, controller.signal);

        if (controller.signal.aborted) return;
        received = true;
        report = { data: result, activityKind: filters.activityKind };
        failed = false;
        supportsActivityBreakdown = result.supportsActivityBreakdown;
        hasAdvisorUsage ||= result.activities.some((row) => row.key === "advisor");

        if (!filters.computerId) computers = result.computers;

        if (filters.requestedServiceTier === undefined) speeds = result.speeds;

        if (!result.supportsActivityBreakdown) {
          availableBots = undefined;
          selectActivity("");
        } else if (!filters.botId && (!filters.activityKind || filters.activityKind === "bot")) {
          availableBots = {
            scope,
            options: result.bots
              .toSorted((a, b) => a.label.localeCompare(b.label))
              .map((bot) => ({
                value: `bot:${bot.key}`,
                label: bot.label,
                description: bot.detail,
                tooltip: bot.detail ? `${bot.label} · ${bot.detail}` : bot.label,
                group: "Individual bots",
              })),
          };
        }
      } catch {
        if (controller.signal.aborted) return;

        if (!received) report = undefined;

        if (!received || reportFailure) failed = true;
      } finally {
        pending = false;
        reportFailure = false;

        if (!controller.signal.aborted) loading = false;
      }
    }

    refreshUsage = () => void refresh(true);

    const unsubscribe = subscribeUsageRefresh(() => void refresh());

    return () => {
      unsubscribe();
      controller.abort();
      refreshUsage = undefined;
    };
  });
</script>

<Dialog
  bind:open
  onexited={() => (report = undefined)}
  title="Usage"
  bare
  fullscreen
  size="output"
  class="settings-density h-[min(90dvh,55rem)]"
>
  <div class="flex h-full min-h-0 flex-col">
    <header
      class="flex shrink-0 items-center gap-3 border-b border-divider bg-surface py-2 pr-3 pl-5 sm:pl-6"
      data-window-drag
    >
      <h2 class="min-w-0 flex-1 text-lg/7 font-semibold">Usage</h2>
      <IconButton
        icon="arrow-path"
        label="Refresh usage"
        iconClass={loading && report ? "motion-safe:animate-spin" : undefined}
        aria-busy={loading}
        disabled={loading}
        onclick={() => refreshUsage?.()}
      />
      <IconButton icon="x-mark" label="Close usage" data-autofocus onclick={() => (open = false)} />
    </header>
    <div class="min-h-0 flex-1 scroll-stable overflow-y-auto overscroll-contain">
      <div class="grid min-w-0 gap-5 p-5 pb-[max(--spacing(5),env(safe-area-inset-bottom))] sm:p-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <SegmentedChoice
            label="Usage view"
            bind:value={view}
            options={[
              { value: "cost", label: "Cost" },
              { value: "tokens", label: "Tokens" },
            ]}
          />
          <SegmentedChoice
            label="Time period"
            bind:value={days}
            options={[
              { value: "1", label: "Today" },
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
            ]}
          />
        </div>
        <div
          class={[
            "grid min-w-0 grid-cols-1 gap-3 min-[360px]:grid-cols-2",
            supportsActivityBreakdown ? "sm:grid-cols-4" : "sm:grid-cols-3",
          ]}
        >
          <Field label="Provider">
            <Select
              bind:value={provider}
              options={[
                { value: "", label: "All providers" },
                ...HARNESSES.map((value) => ({ value, label: HARNESS_NAMES[value] })),
              ]}
            >
              {#snippet leading(option)}
                {#if option.value}<UsageProviderMark provider={option.value} />{:else}<Icon name="table-cells" />{/if}
              {/snippet}
            </Select>
          </Field>
          <Field label="Recording gateway" class="min-w-0">
            <Select bind:value={computerId} options={computerOptions} class="min-w-0" />
          </Field>
          <div class={["min-w-0", !supportsActivityBreakdown && "min-[360px]:col-span-2 sm:col-span-1"]}>
            <Field label="Requested speed" class="min-w-0">
              <Select bind:value={speed} options={speedOptions} class="min-w-0">
                {#snippet leading(option)}
                  {#if option.value.slice(5)}
                    <SpeedIcon tier={option.value.slice(5)} />
                  {:else}
                    <span class="inline-flex h-3.5 w-6 shrink-0" aria-hidden="true"></span>
                  {/if}
                {/snippet}
              </Select>
            </Field>
          </div>
          {#if supportsActivityBreakdown}
            <Field label="Activity" class="min-w-0">
              <Select
                value={activity}
                options={activityOptions}
                onchange={selectActivity}
                aria-label="Activity"
                class="min-w-0"
              />
            </Field>
          {/if}
        </div>
        <p class="-mt-3 text-xs/5 text-zinc-500 dark:text-zinc-400">
          Requested speed may differ from the speed served by the provider.
        </p>
        {#if loading && !report}
          <p
            role="status"
            class="flex items-center justify-center gap-2 py-20 text-sm/6 text-zinc-500 dark:text-zinc-400"
          >
            <Spinner />Loading usage…
          </p>
        {:else if failed}
          <Alert tone="error" title="Could not load usage">
            Check your connection.
            {#snippet actions()}<Button size="sm" onclick={() => refreshUsage?.()}>Try again</Button>{/snippet}
          </Alert>
        {/if}
        {#if report}
          {@const { data, activityKind: reportedActivity } = report}
          {#if data.supportsActivityBreakdown && data.hasUnattributedUsage}
            <Alert tone="info">
              Canopy can’t identify the activity for some recorded usage.
              {#if reportedActivity && reportedActivity !== "unattributed"}Choose Unattributed to view it.{/if}
            </Alert>
          {/if}
          {#if data.totals.reports === 0n}
            <div class="py-12 text-center">
              <h3 class="text-base/6 font-medium sm:text-sm/6">No usage recorded</h3>
              <p class="mx-auto mt-2 max-w-sm text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">
                Try a different period or filter. New activity appears when an agent reports usage.
              </p>
            </div>
          {:else}
            <UsageTotals totals={data.totals} view={selectedView} />
            {#if data.supportsActivityBreakdown && !reportedActivity}
              <UsageActivityBreakdown rows={data.activities} view={selectedView} />
            {/if}
            <UsageChart days={data.days} providers={data.providers} view={selectedView} />
            <UsageBreakdown {data} view={selectedView} bind:group />
          {/if}
          <UsageSources computers={data.computers} />
        {/if}
      </div>
    </div>
  </div>
</Dialog>
