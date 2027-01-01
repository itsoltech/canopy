<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";
  import { onMount, untrack } from "svelte";
  import type { AgentPreviewTarget } from "@canopy/contracts";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import AgentPreviewPanel from "#lib/features/preview/AgentPreviewPanel.svelte";
  import { initialPreviewChoice } from "#lib/features/preview/preview-window.ts";
  import { connectPreviewWindow, type PreviewWindowContext } from "#lib/features/preview/preview-window-context.ts";

  const threadId = $derived(page.params.threadId ?? "");
  let context = $state.raw<PreviewWindowContext>({ state: "connecting" });
  const thread = $derived(context.state === "ready" ? context.thread : undefined);
  const worker = $derived(context.state === "ready" ? context.worker : undefined);
  const threadTitle = $derived(thread?.title || "Preview");
  const away = $derived(context.state === "ready" && context.thread.nodeId ? awayReason(context.computer) : undefined);
  const initial = untrack(() => initialPreviewChoice(page.url.hash));
  let tool = $state(initial.tool);
  let fit = $state(initial.fit);
  let target = $state<AgentPreviewTarget | undefined>(initial.target);
  let workerId = initial.workerId;

  $effect(() => connectPreviewWindow(threadId, (value) => (context = value)));

  // The initial target was selected on a specific worker. Discard it if the thread changes workers.
  $effect.pre(() => {
    if (!worker) return;

    if (workerId && workerId !== worker.id) target = undefined;
    workerId = worker.id;
  });

  onMount(() => {
    if (page.url.hash) replaceState(page.url.pathname + page.url.search, page.state);
  });

  usePageTitle(() => [context.state === "ready" ? context.projectName : undefined, thread?.title, "Preview"]);
</script>

<main class="density-chrome flex h-dvh min-w-0 flex-col bg-surface text-ink">
  <h1 class="min-w-0 shrink-0 truncate border-b border-divider px-3 py-2 text-sm font-medium" title={threadTitle}>
    {threadTitle}
  </h1>
  {#if context.state === "connecting" || context.state === "offline"}
    <p class="m-auto px-4 text-center text-sm text-muted" role="status">
      {context.state === "offline" ? "Reconnect to Canopy to open this preview." : "Connecting to Canopy…"}
    </p>
  {:else if context.state === "unavailable"}
    <p class="m-auto px-4 text-center text-sm text-muted" role="status">
      This thread is unavailable. Open Preview from an active thread.
    </p>
  {:else}
    <div class="min-h-0 min-w-0 flex-1">
      {#key `${threadId}:${worker?.id ?? ""}`}
        <AgentPreviewPanel
          {threadId}
          projectId={thread && !thread.nodeId ? thread.projectId : undefined}
          {worker}
          sharedDevice={context.state === "ready" && context.sharedDevice}
          offline={away ?? ""}
          active
          location="window"
          reportWindow={initial.reportWindow}
          bind:tool
          bind:target
          bind:fit
        />
      {/key}
    </div>
  {/if}
</main>
