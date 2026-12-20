<script lang="ts">
  import type { Snippet } from "svelte";
  import FloatingBotPreview from "./FloatingBotPreview.svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import AgentPreviewMini from "#lib/features/preview/AgentPreviewMini.svelte";
  import { AutomaticPreview } from "#lib/features/preview/automatic-preview.svelte.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { BotPreview } from "../bot-previews.svelte.ts";

  let {
    previews,
    floating = false,
    class: className,
  }: { previews: BotPreview[]; floating?: boolean; class?: ClassValue } = $props();

  const overview = useOverview();

  const available = $derived(
    previews.filter((p) => {
      const thread = overview.threads.get(p.threadId);

      return (
        !thread?.archivedAt &&
        !thread?.deletedAt &&
        (!thread || thread.workerId === p.activity.workerId) &&
        overview.worker(p.activity.workerId)?.online
      );
    }),
  );

  let choice = $state("");

  const index = $derived(
    Math.max(
      0,
      available.findIndex((p) => p.threadId === choice),
    ),
  );

  const current = $derived(available[index]);
  const worker = $derived(current && overview.worker(current.activity.workerId));

  const preview = new AutomaticPreview(() => ({
    connection: overview.connection,
    thread: current && worker ? { id: current.threadId, workerId: worker.id, nodeId: worker.nodeId } : undefined,
    previewActivity: current,
  }));
</script>

{#snippet next()}
  {#if floating}<span class="text-xs text-muted tabular-nums">{index + 1}/{available.length}</span>{/if}
  <IconButton
    size="sm"
    icon="chevron-right"
    label="Show next preview"
    aria-description={`Preview ${index + 1} of ${available.length}`}
    onclick={() => (choice = available[(index + 1) % available.length]?.threadId ?? "")}
  />
{/snippet}

{#snippet card(moveHandle?: Snippet)}
  {#if current && worker && preview.selection}
    {#key current.threadId + ":" + preview.turnId}
      <AgentPreviewMini
        threadId={current.threadId}
        {worker}
        tool={preview.selection.tool}
        target={preview.selection.target}
        activityId={preview.admissionId}
        settled={preview.settled}
        active
        minimized={preview.minimized}
        onminimize={() => (preview.minimized = !preview.minimized)}
        {moveHandle}
        next={floating && available.length > 1 ? next : undefined}
      />
    {/key}
  {/if}
{/snippet}

{#if current && worker && preview.selection}
  {#if floating}
    <FloatingBotPreview minimized={preview.minimized} class={className} children={card} />
  {:else}
    <div class={["flex min-w-0 flex-col items-start gap-1", className]}>
      {#if available.length > 1}
        <div class="flex w-full items-center gap-2 text-sm text-muted">
          <span class="min-w-0 flex-1 truncate" title={worker.name}>{worker.name}</span>
          <span class="shrink-0 tabular-nums">{index + 1} / {available.length}</span>
          {@render next()}
        </div>
      {/if}
      {@render card()}
    </div>
  {/if}
{/if}
