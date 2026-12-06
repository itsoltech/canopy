<script lang="ts">
  import { ui } from "@canopy/contracts";
  import { palette } from "@canopy/domain/design/palette";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ThreadLink from "#lib/features/threads/components/items/ThreadLink.svelte";
  import { sharedRead } from "#lib/shared/queries.svelte.ts";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";

  let { threadId, notice, reply }: { threadId: string; notice: string; reply?: string | undefined } = $props();

  const overview = useOverview();

  const read = $derived(
    sharedRead(`GetThread:${threadId}`, ui.GetThreadResponseSchema, `/api/threads/${encodeURIComponent(threadId)}`),
  );

  // Archived threads can be missing from the overview. Resolve them only when their notices render.
  const thread = $derived(overview.threads.get(threadId) ?? (overview.resyncs ? read.data?.thread : undefined));
  const project = $derived(thread && overview.project(thread.projectId));
  const kind = $derived(project?.kind ?? (thread && !thread.projectId ? "scratch" : undefined));
  const name = $derived(project?.name ?? (kind === "scratch" ? "No project" : undefined));
  const color = $derived(name ? project?.color : palette.zinc[600]);

  const statusNotice =
    /^“(?<title>.+)”(?<computer> on .+)? (?<status>finished|failed|was interrupted|was cancelled|ended|needs input|needs approval|has a partial result)$/su;

  const failedNotice = /^(?<detail>Turn failed[:.].*) \(“(?<title>.+)”(?<computer> on .+)?\)$/su;
  const status = $derived(statusNotice.exec(notice)?.groups);
  const failure = $derived(failedNotice.exec(notice)?.groups);
  const title = $derived(thread?.title || status?.["title"] || failure?.["title"] || "Thread");

  const detail = $derived(
    status?.["status"]
      ? status["status"].replace(/^(?:was )?(\w)/, (_, letter: string) => letter.toUpperCase()) +
          (status["computer"] ?? "")
      : (failure?.["detail"] ?? notice),
  );

  const prefix = $derived(
    failure ? "Failed" : status?.["status"] === "has a partial result" ? "Partial result" : detail,
  );

  const preview = $derived(reply ? (status?.["status"] === "finished" ? reply : `${prefix} · ${reply}`) : detail);
  const tooltip = $derived(reply ? `${detail} · ${reply}` : notice);
</script>

<div
  class="inline-flex max-w-full min-w-0 items-center gap-2 rounded-lg bg-violet-500/5 py-1 ps-1 pe-2 text-sm/5 text-zinc-700 dark:text-zinc-300"
>
  <span class={["flex min-w-0 shrink-0", reply ? "max-w-[50cqw]" : "max-w-[65cqw]"]}>
    <ThreadLink {threadId} label={title} class="min-h-6 pointer-coarse:min-h-11">
      {#snippet mark()}
        <span class="flex shrink-0 items-center" title={name}>
          <ProjectMark name={name ?? "?"} {kind} {color} imageBase64={project?.imageBase64} />
          {#if name}<span class="sr-only">{name}</span>{/if}
        </span>
      {/snippet}
    </ThreadLink>
  </span>
  <span class="relative min-w-0 truncate" title={tooltip}>
    {#if reply && status?.["status"] === "finished"}<span class="sr-only">{detail} · </span>{/if}{preview}
  </span>
</div>
