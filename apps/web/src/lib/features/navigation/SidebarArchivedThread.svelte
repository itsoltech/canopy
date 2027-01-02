<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { formatAge, formatDateTime, isoDateTime } from "#lib/shared/format.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import McpOrigin from "#lib/features/threads/components/McpOrigin.svelte";
  import SidebarThreadLink from "./SidebarThreadLink.svelte";

  let {
    thread,
    current = false,
    class: className,
  }: { thread: ui.Thread; current?: boolean; class?: ClassValue } = $props();

  const overview = useOverview();
  const project = $derived(overview.project(thread.projectId));
  const when = $derived(thread.archivedAt ?? thread.lastActivityAt ?? thread.createdAt);
</script>

<div class={["min-w-0", className]} data-archived-row={thread.id}>
  <SidebarThreadLink
    {thread}
    {current}
    compact
    quickArchive
    class="sidebar-row-padding flex h-10 w-full min-w-0 items-center gap-2 rounded-lg sm:h-9 pointer-coarse:h-12"
  >
    <ProjectMark
      name={project?.name ?? "?"}
      kind={project?.kind}
      color={project?.color}
      imageBase64={project?.imageBase64}
      class="opacity-50"
    />
    <span
      class="min-w-0 flex-1 truncate text-base/5.5 text-zinc-500 group-aria-[current=page]:text-zinc-950 sm:text-sm/5 dark:text-zinc-400 dark:group-aria-[current=page]:text-white"
      >{thread.title}</span
    >
    {#if thread.createdViaMcp}<McpOrigin />{/if}
    <time
      datetime={isoDateTime(when)}
      title={formatDateTime(when)}
      class="sidebar-swap-resting w-16 shrink-0 truncate text-right text-sm/5 text-zinc-500 tabular-nums sm:text-xs/4.5 dark:text-zinc-400"
      >{formatAge(when, clock.now)}</time
    >
  </SidebarThreadLink>
</div>
