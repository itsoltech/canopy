<script lang="ts">
  import type { bots, ui } from "@canopy/contracts";
  import { activityOf, asksAgent, workingLabel } from "@canopy/domain/thread-activity";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import { formatRelative, formatDateTime } from "#lib/shared/format.ts";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let { item, thread }: { item: bots.BotDelegatedThread; thread: ui.Thread } = $props();
  const overview = useOverview();
  const project = $derived(overview.project(thread.projectId));
  const name = $derived(item.desktopComputer || (project?.name ?? (thread.projectId ? "" : "No project")));
  const at = $derived(activityOf(thread));
  const task = $derived(item.state === "working" && thread.tasks?.current ? thread.tasks : undefined);

  const label = $derived.by(() => {
    switch (item.state) {
      case "waiting":
        return asksAgent(thread) ? "Asking agent" : "Needs input";
      case "working":
        return workingLabel(thread, clock.now);
      case "queued":
        return "Queued";
      case "background":
        return "Running in background";
      case "finished":
        if (thread.lastTurnStatus === "failed" || thread.status === "failed") return "Failed";

        if (thread.lastTurnStatus === "interrupted" || thread.status === "interrupted") return "Stopped";

        return "Finished";
      default:
        return "Idle";
    }
  });

  const title = $derived(thread.title || "Untitled thread");
</script>

<li>
  <a
    href="/threads/{encodeURIComponent(item.threadId)}"
    {title}
    class="-mx-2 flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 focus-ring hover:bg-zinc-950/4 dark:hover:bg-white/5"
  >
    <span class="flex h-lh shrink-0 items-center self-start">
      {#if item.desktopComputer}
        <Icon name="computer-desktop" />
      {:else}
        <ProjectMark
          name={name || "?"}
          kind={project?.kind ?? (!thread.projectId ? "scratch" : undefined)}
          color={project?.color}
          imageBase64={project?.imageBase64}
        />
      {/if}
    </span>
    <span class="grid min-w-0 flex-1 gap-0.5">
      <span class="line-clamp-2 text-pretty wrap-anywhere">{title}</span>
      <span
        class={[
          "min-w-0 text-sm/5 text-muted sm:text-xs/5",
          item.desktopComputer ? "wrap-anywhere" : "flex flex-wrap items-center gap-x-1.5",
        ]}
        title={formatDateTime(at)}
      >
        <span
          class={[
            "shrink-0",
            item.state === "working" && "text-blue-700 dark:text-blue-400",
            item.state === "waiting" && "text-amber-700 dark:text-amber-400",
            label === "Failed" && "text-rose-700 dark:text-rose-400",
          ]}
        >
          {label}{item.state === "finished" && at ? ` ${formatRelative(at, clock.now)}` : ""}
        </span>
        {#if item.desktopComputer}
          · {name}{:else if name}<span class="truncate" title={name}>· {name}</span>{/if}
      </span>
      {#if task}
        <span class="truncate text-sm/5 text-muted sm:text-xs/5" title={task.current}
          >{task.completed}/{task.total} done · {task.current}</span
        >
      {/if}
    </span>
    <Icon name="chevron-right" size="xs" />
  </a>
</li>
