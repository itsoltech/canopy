<script lang="ts" module>
  import { MediaQuery } from "svelte/reactivity";

  // Beside the row where the sidebar leaves room; under it in the phone drawer. One query for every row.
  const beside = new MediaQuery("min-width: 40rem");
</script>

<script lang="ts">
  import { threadAcpAgent } from "@canopy/domain/provider-instances";
  import { unfinishedThreadTasks } from "@canopy/domain/task-list";
  import TaskProgressMark from "./tasks/TaskProgressMark.svelte";
  import { headLabel } from "@canopy/domain/git-heads";
  import { composerChoices } from "@canopy/client-state/composer-choices";
  import type { ui } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import { goalLook } from "#lib/features/goals/goals.ts";
  import { effortLevel } from "#lib/features/models/catalog.ts";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { osLabel } from "#lib/features/overview/workers.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { basename } from "#lib/shared/format.ts";
  import HoverCard, { type HoverTriggerProps } from "#lib/shared/ui/HoverCard.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import { dotTones, textTones } from "#lib/shared/ui/tone.ts";
  import { byActivity, workState } from "./activity.ts";
  import { isUnprompted, permissionLabel, permissionLook, providerLabel } from "./labels.ts";
  import { instanceLabel, instanceOf, providerKeyOf } from "./providers.ts";
  import { isSide, sideMark } from "./thread-tree.ts";
  import ThreadOrigin from "./components/ThreadOrigin.svelte";
  import SummaryRow from "./components/SummaryRow.svelte";
  import ThreadStatusText from "./ThreadStatusText.svelte";
  import ScheduleOrigin from "#lib/features/schedules/ScheduleOrigin.svelte";
  import ComputerAwayBar from "#lib/features/computers/ComputerAwayBar.svelte";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import ThreadHoverPullRequests from "#lib/features/github/ThreadHoverPullRequests.svelte";

  /**
   * A thread's summary next to its row in lists: title, project, worker, folder, agent
   * (model, effort, profile), permission mode, what it does now (status, background tasks, goal) and the
   * first side threads with theirs. Hover or keyboard focus opens it, tap-and-hold on touch; a tap still
   * opens the thread. `row` renders the list row, spreading the trigger props on its link. The same facts
   * are on the thread's page (details panel).
   */
  const SIDES_SHOWN = 3;
  const muted = "size-4 fill-zinc-400 dark:fill-zinc-500";

  let {
    thread,
    row,
    touch = "press",
    disabled = false,
  }: { thread: ui.Thread; row: Snippet<[HoverTriggerProps]>; touch?: "press" | "none"; disabled?: boolean } = $props();

  const overview = useOverview();
  const away = $derived(thread.nodeId ? awayReason(overview.computer(thread.nodeId)) : undefined);
</script>

<HoverCard
  label="Thread {thread.title}"
  placement={beside.current ? "right-start" : "bottom-start"}
  {touch}
  {disabled}
  class={thread.pullRequestCount || thread.newestPullRequest ? "w-96 max-w-[calc(100vw-1rem)]" : "w-80"}
  maxHeight={thread.pullRequestCount || thread.newestPullRequest
    ? "var(--float-available-height, calc(100dvh - 1rem))"
    : undefined}
>
  {#snippet trigger(props)}{@render row(props)}{/snippet}
  {@const project = overview.project(thread.projectId)}
  {@const worker = overview.worker(thread.workerId)}
  {@const provider = providerKeyOf(thread.provider)}
  {@const instance =
    provider && thread.providerProfileId ? instanceOf(worker, provider, thread.providerProfileId) : undefined}
  {@const agent = threadAcpAgent(thread, worker)}
  {@const permissionMode = composerChoices(thread, []).permissionMode}
  {@const permission = permissionLook(permissionMode)}
  {@const goal = thread.goalStatus ? goalLook(thread.goalStatus) : undefined}
  {@const tasks = unfinishedThreadTasks(thread)}
  {@const sides = isSide(thread)
    ? []
    : [...overview.threads.values()]
        .filter((t) => !t.spawnedByAgent && isSide(t) && t.parentThreadId === thread.id)
        .sort(byActivity)}
  <div class="grid gap-3 text-sm/5 text-zinc-600 sm:text-xs/5 dark:text-zinc-400">
    <p class="text-base/6 font-semibold text-pretty text-zinc-950 sm:text-sm/5 dark:text-white">{thread.title}</p>
    <ScheduleOrigin {thread} />
    {#if thread.startedByThreadId}<ThreadOrigin sourceId={thread.startedByThreadId} />{/if}
    {#if away}
      <ComputerAwayBar computer={overview.computer(thread.nodeId)} reason={away} class="px-0" />
    {/if}
    <ul role="list" class="grid gap-1.5">
      <SummaryRow>
        {#snippet mark()}<ProjectMark
            name={project?.name ?? "?"}
            kind={project?.kind}
            color={project?.color}
            imageBase64={project?.imageBase64}
            class="size-4"
          />{/snippet}
        <span class="truncate">{project?.name ?? "Unknown project"}</span>
      </SummaryRow>
      {#if thread.nodeId && !away}
        <SummaryRow>
          {#snippet mark()}<Icon name="link" class={muted} />{/snippet}
          <span class="truncate">On {overview.machine(thread.nodeId)}</span>
        </SummaryRow>
      {/if}
      <SummaryRow>
        {#snippet mark()}<Icon name="computer-desktop" class={muted} />{/snippet}
        <span class="wrap-anywhere whitespace-normal">{worker?.name ?? "Unknown worker"}</span>
        {#snippet aside()}<StatusDot tone={worker?.online ? "emerald" : "neutral"} />{worker?.online
            ? osLabel(worker.os)
            : "Offline"}{/snippet}
      </SummaryRow>
      <SummaryRow>
        {#snippet mark()}<Icon name="folder" class={muted} />{/snippet}
        {#if project?.kind === "scratch"}<span class="truncate" title={thread.cwd}>Scratch folder</span>{:else}<code
            class="truncate font-mono"
            title={thread.cwd}>{basename(thread.cwd)}</code
          >{/if}
      </SummaryRow>
      {#if thread.worktree}
        <SummaryRow>
          {#snippet mark()}<Icon name="git-fork" class={muted} />{/snippet}
          <code class="font-mono wrap-anywhere whitespace-normal" title={thread.worktree.path}
            >{headLabel(thread.worktree)}</code
          >
          {#snippet aside()}<span class="text-zinc-500">Worktree</span>{/snippet}
        </SummaryRow>
      {:else if thread.checkoutHead && project?.kind !== "scratch"}
        <SummaryRow>
          {#snippet mark()}<Icon name="git-fork" class={muted} />{/snippet}
          <code class="font-mono wrap-anywhere whitespace-normal" title={headLabel(thread.checkoutHead)}
            >{headLabel(thread.checkoutHead)}</code
          >
        </SummaryRow>
      {/if}
      <SummaryRow>
        {#snippet mark()}{#if provider}<ProviderIcon
              {provider}
              agentId={agent?.agentId}
              class="size-4 opacity-70"
            />{:else}<Icon name="cpu-chip" class={muted} />{/if}{/snippet}
        <span class="truncate"
          >{!instance && agent?.label ? agent.label : providerLabel(thread.provider)}{thread.model
            ? ` ${thread.model}`
            : ""}{thread.effort ? ` · ${effortLevel(thread.effort).label}` : ""}</span
        >
        {#snippet aside()}{#if thread.providerProfileId}<span class="text-zinc-500"
              >{instance ? instanceLabel(instance) : thread.providerProfileId}</span
            >{/if}{/snippet}
      </SummaryRow>
      <SummaryRow>
        {#snippet mark()}<Icon name={permission.icon} class={["size-4", permission.iconClass]} />{/snippet}
        <span class={["truncate", isUnprompted(permissionMode) && permission.textClass]}
          >{permissionLabel(permissionMode)}</span
        >
      </SummaryRow>
      <SummaryRow>
        {#snippet mark()}<Icon name="signal" class={muted} />{/snippet}
        {#if away}
          <span>Last synced status: {thread.status.replaceAll("_", " ")}</span>
        {:else}
          {#if workState(thread) === "idle" && thread.status === "idle"}<span
              >Idle<span class="text-zinc-400 dark:text-zinc-600">{" · "}</span></span
            >{/if}
          <ThreadStatusText {thread} />
          {#if thread.backgroundTasks > 0}
            <span class={["flex shrink-0 items-center gap-0.5 tabular-nums", textTones.sky]}
              ><Icon name="bolt" class="size-3.5" />{thread.backgroundTasks} in background</span
            >
          {/if}
        {/if}
      </SummaryRow>
      {#if tasks}
        <SummaryRow>
          {#snippet mark()}<TaskProgressMark completed={tasks.completed} total={tasks.total} />{/snippet}
          <span class="truncate text-zinc-700 dark:text-zinc-300">{tasks.current || "Tasks"}</span>
          {#snippet aside()}<span class="tabular-nums">{tasks.completed} of {tasks.total} done</span>{/snippet}
        </SummaryRow>
      {/if}
      {#if goal}
        <SummaryRow>
          {#snippet mark()}<Icon name="flag" class={["size-4", dotTones[goal.tone]]} />{/snippet}
          <span class={["truncate", textTones[goal.tone]]}>Goal: {goal.label.toLowerCase()}</span>
        </SummaryRow>
      {/if}
    </ul>
    {#if thread.pullRequestCount || thread.newestPullRequest}
      <ThreadHoverPullRequests {thread} class="border-t border-zinc-950/5 pt-2 dark:border-white/8" />
    {/if}
    {#if sides.length > 0}
      <div class="grid gap-1.5 border-t border-zinc-950/5 pt-3 dark:border-white/8">
        <p class="text-zinc-500">{sides.length} side {sides.length === 1 ? "thread" : "threads"}</p>
        <ul role="list" class="grid gap-1.5">
          {#each sides.slice(0, SIDES_SHOWN) as side (side.id)}
            {@const look = sideMark(side)}
            <SummaryRow>
              {#snippet mark()}<Icon name={look.icon} class={["size-4", look.iconClass]} />{/snippet}
              <span class="truncate text-zinc-700 dark:text-zinc-300">{side.title}</span>
              {#snippet aside()}{#if away}<span>{side.status.replaceAll("_", " ")}</span>{:else}<ThreadStatusText
                    thread={side}
                  />{/if}{/snippet}
            </SummaryRow>
          {/each}
        </ul>
        {#if sides.length > SIDES_SHOWN}<p class="text-zinc-500">and {sides.length - SIDES_SHOWN} more</p>{/if}
      </div>
    {/if}
  </div>
</HoverCard>
