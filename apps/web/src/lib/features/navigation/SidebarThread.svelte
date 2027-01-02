<script lang="ts">
  import { threadDraftPresence } from "#lib/features/drafts/presence.svelte.ts";
  import DraftMarker from "#lib/features/drafts/DraftMarker.svelte";
  import type { ui } from "@canopy/contracts";
  import { threadRowPlace } from "@canopy/domain/git-heads";
  import { threadAcpAgent } from "@canopy/domain/provider-instances";
  import { threadRowMarks } from "@canopy/ui/thread-row";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { providerLabel } from "#lib/features/threads/labels.ts";
  import { providerKeyOf } from "#lib/features/threads/providers.ts";
  import ThreadActivityMark from "#lib/features/threads/ThreadActivityMark.svelte";
  import ThreadGoalMark from "#lib/features/threads/ThreadGoalMark.svelte";
  import ThreadTasksMark from "#lib/features/threads/tasks/ThreadTasksMark.svelte";
  import { unfinishedThreadTasks } from "@canopy/domain/task-list";
  import SidebarThreadStatus from "./SidebarThreadStatus.svelte";
  import SidebarThreadLink from "./SidebarThreadLink.svelte";
  import SidebarThreadBranch from "./SidebarThreadBranch.svelte";
  import SidebarThreadPullRequests from "./SidebarThreadPullRequests.svelte";
  import SwapText from "#lib/shared/ui/SwapText.svelte";
  import ThreadOrigin from "#lib/features/threads/components/ThreadOrigin.svelte";
  import McpOrigin from "#lib/features/threads/components/McpOrigin.svelte";
  import ScheduleOrigin from "#lib/features/schedules/ScheduleOrigin.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import { showsWorker } from "#lib/features/overview/workers.ts";
  import { needsYou, workState } from "#lib/features/threads/activity.ts";
  import { formatCount } from "#lib/shared/format.ts";
  import { goto } from "$app/navigation";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";

  /**
   * One thread in the inbox: project and status, title, then where it runs (branch, computer, place),
   * its marks (task list progress, goal, side threads, started by an agent, linked pull requests) and provider.
   * Project headings supply project identity. Worktree headings also supply the directory and branch;
   * local-only worktree cards keep the title, status and provider together, with marks below.
   * `sides` = number of side threads under it.
   * What it does leads the row (ThreadActivityMark in the avatar's place, background tasks with their count);
   * working rows keep their text contrast, finished unseen ones and those that need you stand out. Hover,
   * focus or tap-and-hold shows its summary (ThreadHoverCard).
   */
  let {
    thread,
    project,
    worker,
    sides = 0,
    snoozed = false,
    current = false,
    groupedProject = false,
    groupedWorktree = false,
    subagentsNeedingInput = [],
  }: {
    thread: ui.Thread;
    project: ui.Project | undefined;
    worker: ui.Worker | undefined;
    sides?: number;
    snoozed?: boolean;
    current?: boolean;
    groupedProject?: boolean;
    groupedWorktree?: boolean;
    subagentsNeedingInput?: readonly ui.Thread[];
  } = $props();

  const provider = $derived(providerKeyOf(thread.provider));
  const activity = $derived(subagentsNeedingInput[0] ?? thread);
  const activityState = $derived(workState(activity));

  const showActivity = $derived(
    !groupedProject || activityState === "needs" || activityState === "asks" || activityState === "background",
  );

  const overview = useOverview();
  const computer = $derived(overview.computer(thread.nodeId));
  const away = $derived(thread.nodeId ? awayReason(computer) : undefined);
  const row = $derived(threadRowPlace(thread, project));

  const place = $derived(
    groupedWorktree || (groupedProject && row.place.toLowerCase() === project?.name.toLowerCase()) ? "" : row.place,
  );

  const branch = $derived(groupedWorktree ? "" : row.branch);

  const showWorker = $derived(showsWorker(thread, worker, overview.workers, overview.computers.size));

  const inlineProvider = $derived(groupedWorktree && !showWorker);
  const draft = threadDraftPresence(() => thread.id);

  const tasks = $derived(unfinishedThreadTasks(thread));
  const tasksByTitle = $derived(Boolean(branch && !groupedProject && tasks));
  const compactWorker = $derived(Boolean(branch && showWorker));

  const locationLabel = $derived(
    [showWorker ? (worker?.name ?? "Unknown worker") : "", place].filter(Boolean).join(" · "),
  );

  const hasMarks = $derived(
    Boolean(
      thread.goalStatus ||
      (!tasksByTitle && tasks) ||
      thread.scheduleId ||
      thread.startedByThreadId ||
      thread.spawnedByAgent ||
      thread.pullRequestCount ||
      thread.newestPullRequest ||
      sides,
    ),
  );

  const acpAgent = $derived(threadAcpAgent(thread, worker));
  const providerName = $derived(acpAgent?.label || providerLabel(thread.provider));

  function pluginAction(action: string) {
    if (action !== "thread.open") return false;
    void goto(`/threads/${encodeURIComponent(thread.id)}`);

    return true;
  }
</script>

{#snippet providerMark()}
  <span class="flex size-3.5 shrink-0 items-center justify-center">
    {#if provider}<span
        class="sidebar-swap-resting flex"
        title={thread.providerProfileId ? `${providerName} · ${thread.providerProfileId}` : providerName}
        ><ProviderIcon
          {provider}
          agentId={acpAgent?.agentId}
          label={providerName}
          size="sm"
          opacity={threadRowMarks.providerOpacity}
        /></span
      >{/if}
  </span>
{/snippet}

{#snippet marks()}
  {#if !tasksByTitle}<ThreadTasksMark {thread} />{/if}
  <ThreadGoalMark {thread} />
  <ScheduleOrigin {thread} compact />
  {#if thread.startedByThreadId}<ThreadOrigin sourceId={thread.startedByThreadId} compact />{/if}
  {#if sides > 0}<span class="flex items-center gap-0.5" title="{sides} side {sides === 1 ? 'thread' : 'threads'}"
      ><Icon name="arrows-right-left" class="size-3.5" />{sides}</span
    >{/if}
  {#if thread.spawnedByAgent}<Icon
      name="sparkles"
      class="size-3.5 text-violet-500 dark:text-violet-400"
      label="Started by an agent"
    />{/if}
  <SidebarThreadPullRequests {thread} />
{/snippet}

{#snippet title()}
  <SwapText
    text={thread.title}
    live={thread.titleGenerating}
    class={[
      "sidebar-row-title h-5.5 min-w-0 flex-1 overflow-hidden text-base/5.5 sm:h-(--sidebar-title-line) sm:text-sm/(--sidebar-title-line)",
      thread.titleGenerating
        ? "text-zinc-500 dark:text-zinc-400"
        : "text-zinc-800 group-aria-[current=page]:text-zinc-950 group-data-result:text-zinc-950 dark:text-zinc-200 dark:group-aria-[current=page]:text-white dark:group-data-result:text-white",
    ]}
  />
  {#if thread.createdViaMcp}<McpOrigin />{/if}
{/snippet}

<PluginPoint
  target="threads.listRow"
  model={{ title: thread.title, current, activity: activityState }}
  instance={thread.id}
  onaction={pluginAction}
>
  <SidebarThreadLink
    {thread}
    {current}
    {snoozed}
    quickArchive
    {groupedWorktree}
    {inlineProvider}
    dense={groupedProject}
    needsAttention={needsYou(thread) || subagentsNeedingInput.length > 0}
    class={[
      "sidebar-row-padding grid gap-0.5",
      groupedProject
        ? "sidebar-group-thread rounded-lg py-[calc(var(--theme-space)*1.5)] sm:py-(--theme-space) pointer-coarse:py-1.5 sm:pointer-coarse:py-1"
        : "rounded-xl py-[calc(var(--theme-space)*2)] pointer-coarse:py-2",
    ]}
  >
    <span class={["relative flex min-w-0 items-center", groupedProject ? "gap-2" : "gap-1"]}>
      <span class={groupedProject ? "sidebar-group-activity" : "flex shrink-0"}>
        {#if away}
          <span class="grid size-5 shrink-0 place-items-center">
            <Icon name="link" class="fill-zinc-400 dark:fill-zinc-500" />
          </span>
        {:else if snoozed}
          <span class="grid size-5 shrink-0 place-items-center">
            <ProjectMark
              name={project?.name ?? "?"}
              kind={project?.kind}
              color={project?.color}
              imageBase64={project?.imageBase64}
            />
          </span>
        {:else if showActivity}
          <ThreadActivityMark thread={activity} class="sidebar-row-activity">
            {#snippet idle()}
              {#if !groupedProject}<ProjectMark
                  name={project?.name ?? "?"}
                  kind={project?.kind}
                  color={project?.color}
                  imageBase64={project?.imageBase64}
                />{/if}
            {/snippet}
          </ThreadActivityMark>
        {/if}
      </span>
      {#if groupedProject}
        {@render title()}
      {:else}<span class="min-w-0 flex-1 truncate text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400"
          >{project?.name ?? "Unknown project"}</span
        >{/if}
      <SidebarThreadStatus
        {thread}
        {snoozed}
        compact={inlineProvider}
        label={!needsYou(thread) && subagentsNeedingInput.length
          ? subagentsNeedingInput.length === 1
            ? "Subagent needs input"
            : `${formatCount(subagentsNeedingInput.length)} subagents need input`
          : undefined}
      />
      {#if inlineProvider}{@render providerMark()}{/if}
    </span>
    {#if !groupedProject}<div
        class="flex min-w-0 items-center gap-1 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400"
      >
        {@render title()}
        {#if tasksByTitle}<ThreadTasksMark {thread} />{/if}
        {#if !tasksByTitle || draft.current}<DraftMarker threadId={thread.id} />{/if}
      </div>{/if}
    {#if !inlineProvider || hasMarks || draft.current}
      <span class="flex min-w-0 items-start gap-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
        <span
          class={["flex min-w-0 flex-1 items-center gap-y-0.5", groupedProject ? "flex-wrap gap-x-2" : "gap-x-1.5"]}
        >
          <!-- Size the branch first. The worker label uses only the space remaining beside it. -->
          {#if locationLabel || branch}
            <span
              class={[
                "flex min-w-0 items-center gap-1",
                groupedProject ? compactWorker && "flex-auto" : "@container/checkout flex-1",
              ]}
            >
              {#if branch}<SidebarThreadBranch {branch} label={row.branchLabel} />{/if}
              {#if locationLabel}
                <span
                  class={[
                    "flex items-center gap-1",
                    compactWorker ? "@container/worker min-w-3.5 flex-1" : "min-w-0",
                    branch && !showWorker && "max-w-2/5",
                  ]}
                  title={locationLabel}
                >
                  {#if showWorker}<Icon
                      name="computer-desktop"
                      class="size-3.5 {worker?.online
                        ? 'fill-zinc-400 dark:fill-zinc-500'
                        : 'fill-zinc-300 dark:fill-zinc-700'}"
                    />{/if}
                  <span class={["truncate", compactWorker && "@max-[3.5rem]/worker:sr-only"]}>{locationLabel}</span>
                </span>
              {/if}
            </span>
          {/if}
          {#if hasMarks}
            <span
              class={groupedProject
                ? "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
                : "ml-auto flex shrink-0 items-center gap-2"}
            >
              {@render marks()}
            </span>
          {/if}
          {#if groupedProject && draft.current}<DraftMarker threadId={thread.id} />{/if}
        </span>
        {#if !inlineProvider}<span class="flex h-5 items-center sm:h-4.5">{@render providerMark()}</span>{/if}
      </span>
    {/if}
  </SidebarThreadLink>
</PluginPoint>
