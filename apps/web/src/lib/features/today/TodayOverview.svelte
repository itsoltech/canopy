<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { localDay } from "@canopy/client-state/today-plan";
  import { listsThreads, sharesThreads } from "@canopy/domain/computer-presence";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { activitySources } from "#lib/features/desktop/activity-sources.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import { useShell } from "#lib/features/navigation/shell.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { resumeNewThread } from "#lib/features/projects/placement.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import AddPriority from "./AddPriority.svelte";
  import ComingUp from "./ComingUp.svelte";
  import DailyPlan from "./DailyPlan.svelte";
  import TodayCard from "./TodayCard.svelte";
  import TodayLink from "./TodayLink.svelte";
  import TodayList from "./TodayList.svelte";
  import { todayPlan } from "./plan.svelte.ts";
  import { priorityCount } from "./priorities.ts";
  import { draftTimes, summarizeToday } from "./summary.ts";

  let { class: className }: { class?: ClassValue } = $props();
  const shell = useShell();
  const overview = useOverview();
  const settings = useSettings();
  const gateway = useGatewayCapabilities();
  const weekday = new Intl.DateTimeFormat("en", { weekday: "long" });
  const date = new Intl.DateTimeFormat("en", { month: "long", day: "numeric" });
  const bots = $derived(settings.loaded && settings.moduleEnabled("bots") && gateway?.supportsMethod("ListBots"));
  const index = $derived(gateway && activitySources(overview, settings, gateway));

  const partial = $derived(
    index &&
      (index.staleBotHomes.size > 0 ||
        [...index.computers.values()].some(
          (home) => listsThreads(home) && (!sharesThreads(home) || home.unavailableReason),
        )),
  );

  const drafts = $derived.by(() => {
    void webDrafts.version;

    return draftTimes(webDrafts.local.list());
  });

  const hasDraft = $derived(drafts.has(""));

  const setAside = $derived(
    new Set([...todayPlan.today.filter((entry) => entry.done), ...todayPlan.later].map((entry) => entry.id)),
  );

  const summary = $derived(index && summarizeToday({ ...index, now: clock.now }, drafts, setAside));

  $effect(() => (bots ? botList.use() : undefined));
</script>

<div class={["@container min-h-0 flex-1 overflow-y-auto overscroll-contain", className]}>
  <div class="mx-auto grid max-w-5xl grid-cols-1 gap-4 px-4 pt-4 pb-12 @xl:gap-6 @xl:px-8 @xl:pt-8">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold text-balance @xl:text-2xl @xl:tracking-tight">
        <time datetime={localDay(new Date(clock.now))}>
          {weekday.format(clock.now)}<span class="@max-xl:sr-only">{", "}</span><span
            class="@max-xl:block @max-xl:text-sm @max-xl:font-normal @max-xl:text-muted">{date.format(clock.now)}</span
          >
        </time>
      </h1>
      <ButtonLink
        href={hasDraft ? resumeNewThread : "/threads/new"}
        icon={hasDraft ? "pencil-square" : "plus"}
        variant="primary"
        size="sm"
      >
        {hasDraft ? "Continue draft" : "Start a thread"}
      </ButtonLink>
    </header>
    {#if !summary}
      <p role="status" class="text-base/6 text-muted sm:text-sm/6">
        {overview.resyncs ? "Reconnecting…" : "Loading activity…"}
      </p>
    {:else}
      {#if bots && botList.error}
        <div role="alert" class="flex flex-wrap items-center gap-2 text-base/6 sm:text-sm/6">
          Canopy couldn’t load bots.
          <Button size="sm" onclick={() => botList.refresh()}>Retry</Button>
        </div>
      {:else if bots && !botList.synchronized}
        <p role="status" class="text-base/6 text-muted sm:text-sm/6">Loading bots…</p>
      {:else if partial}
        <p role="status" class="text-base/6 text-muted sm:text-sm/6">Only connected computers show activity here.</p>
      {/if}
      <div class="grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @4xl:gap-5">
        <div class="grid min-w-0 grid-cols-1 gap-4">
          <TodayList
            section="attention"
            items={summary.attention}
            key={(item) => item.href}
            empty="No pending decisions."
          >
            {#snippet actions()}
              {#if shell.openDecisions}
                <Button size="sm" variant="text" onclick={shell.openDecisions}>Open decisions</Button>
              {/if}
            {/snippet}
            {#snippet children(item, tone)}<TodayLink {item} {tone} />{/snippet}
          </TodayList>
          <TodayList
            section="working"
            items={summary.working}
            key={(item) => item.href}
            empty={bots ? "No agents or bots are working." : "No agents are working."}
          >
            {#snippet children(item, tone)}<TodayLink {item} {tone} />{/snippet}
          </TodayList>
          <TodayList
            section="completed"
            items={summary.completed}
            key={(item) => item.href}
            empty="No replies yet today."
          >
            {#snippet children(item, tone)}<TodayLink {item} {tone} when="time" />{/snippet}
          </TodayList>
        </div>
        <div class="grid min-w-0 grid-cols-1 gap-4">
          {#if todayPlan.scope}
            {#key todayPlan.scope}
              <TodayCard section="plan">
                {#snippet actions()}<AddPriority />{/snippet}
                <div class="border-t border-zinc-950/8 py-2 dark:border-white/10">
                  <DailyPlan class="-mx-2" status={todayPlan.today.length ? priorityCount(overview) : ""} />
                </div>
              </TodayCard>
            {/key}
          {/if}
          {#if gateway?.supports("/settings/schedules")}<ComingUp />{/if}
          <TodayList
            section="unfinished"
            items={summary.unfinished}
            key={(item) => item.href}
            empty="No drafts or interrupted turns."
          >
            {#snippet children(item, tone)}<TodayLink {item} {tone} when="age" />{/snippet}
          </TodayList>
        </div>
      </div>
    {/if}
  </div>
</div>
