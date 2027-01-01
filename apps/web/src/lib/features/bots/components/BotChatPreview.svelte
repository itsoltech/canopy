<script lang="ts">
  import type { Snippet } from "svelte";
  import FloatingBotPreview from "./FloatingBotPreview.svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import AgentPreviewMini from "#lib/features/preview/AgentPreviewMini.svelte";
  import { AutomaticPreview } from "#lib/features/preview/automatic-preview.svelte.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { availablePreview, type BotPreview, type DirectBotPreview } from "../bot-previews.svelte.ts";

  let {
    previews,
    direct,
    minimizedTurn = $bindable(""),
    floating = false,
    class: className,
  }: {
    previews: BotPreview[];
    direct: DirectBotPreview | undefined;
    minimizedTurn?: string;
    floating?: boolean;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();

  const available = $derived.by(() => {
    const threads = previews.filter((p) => availablePreview(overview, p));

    return direct?.turn.desktopApp.trim() ? [direct, ...threads] : threads;
  });

  function key(item: DirectBotPreview | BotPreview) {
    return "threadId" in item ? item.threadId : JSON.stringify([item.botId, item.turn.turnId]);
  }

  let choice = $state("");

  const index = $derived(
    Math.max(
      0,
      available.findIndex((p) => key(p) === choice),
    ),
  );

  const selected = $derived(available[index]);
  const activeDirect = $derived(selected && "turn" in selected ? selected : undefined);
  const current = $derived(selected && "threadId" in selected ? selected : undefined);
  const worker = $derived(current && overview.worker(current.activity.workerId));

  const preview = new AutomaticPreview(() => ({
    connection: overview.connection,
    thread: current && worker ? { id: current.threadId, workerId: worker.id, nodeId: worker.nodeId } : undefined,
    previewActivity: current,
  }));

  const computer = $derived(activeDirect?.turn.desktopComputer ?? worker?.name);
  const minimized = $derived(activeDirect ? minimizedTurn === key(activeDirect) : preview.minimized);

  function advance() {
    const item = available[(index + 1) % available.length];

    if (item) choice = key(item);
  }

  function toggle() {
    if (activeDirect) minimizedTurn = minimized ? "" : key(activeDirect);
    else preview.minimized = !preview.minimized;
  }
</script>

{#snippet next()}
  {#if floating}<span class="text-xs text-muted tabular-nums">{index + 1}/{available.length}</span>{/if}
  <IconButton
    size="sm"
    icon="chevron-right"
    label="Show next preview"
    aria-description={`Preview ${index + 1} of ${available.length}`}
    onclick={advance}
  />
{/snippet}

{#snippet card(moveHandle?: Snippet)}
  {#if activeDirect}
    <AgentPreviewMini
      threadId=""
      direct={activeDirect}
      tool={activeDirect.tool}
      activityId={activeDirect.turn.turnId}
      settled={false}
      active
      {minimized}
      onminimize={toggle}
      {moveHandle}
      next={floating && available.length > 1 ? next : undefined}
    />
  {:else if current && worker && preview.selection}
    {#key current.threadId + ":" + preview.turnId}
      <AgentPreviewMini
        threadId={current.threadId}
        {worker}
        tool={preview.selection.tool}
        target={preview.selection.target}
        activityId={preview.admissionId}
        settled={preview.settled}
        active
        {minimized}
        onminimize={toggle}
        {moveHandle}
        next={floating && available.length > 1 ? next : undefined}
      />
    {/key}
  {/if}
{/snippet}

{#if activeDirect || (current && worker && preview.selection)}
  {#if floating}
    <FloatingBotPreview {minimized} class={className} children={card} />
  {:else}
    <div class={["flex min-w-0 flex-col items-start gap-1", className]}>
      {#if available.length > 1}
        <div class="flex w-full items-center gap-2 text-sm text-muted">
          <span class="min-w-0 flex-1 truncate" title={computer}>{computer}</span>
          <span class="shrink-0 tabular-nums">{index + 1} / {available.length}</span>
          {@render next()}
        </div>
      {/if}
      {@render card()}
    </div>
  {/if}
{/if}
