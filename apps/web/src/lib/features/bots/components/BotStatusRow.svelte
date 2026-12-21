<script lang="ts">
  import { bots } from "@canopy/contracts";
  import { botChatStep } from "@canopy/client-state/bot-chat-activity";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import Button from "#lib/shared/ui/Button.svelte";
  import { directStatus, type BotPreview, type DirectBotPreview } from "../bot-previews.svelte.ts";
  import DesktopTaskStatus from "./DesktopTaskStatus.svelte";
  import BotStatusLine from "./BotStatusLine.svelte";

  let {
    bot,
    activity,
    direct,
    turns,
    previews,
    onchangeworker,
  }: {
    bot: ParticipantView;
    turns: bots.BotPreviewTurn[];
    previews: BotPreview[];
    direct: DirectBotPreview | undefined;
    activity?: bots.BotChatActivity | undefined;
    onchangeworker?: (() => void) | undefined;
  } = $props();

  const tasks = $derived(
    turns.slice(0, 4).filter((turn) => turn.desktopComputer.trim() && turn.threadId && turn.turnId),
  );

  const step = $derived.by(() => {
    const current = botChatStep(activity);

    if (direct && (!current || current.active)) return { label: directStatus(direct), active: true };

    return tasks.length && activity === bots.BotChatActivity.WAITING_FOR_THREAD_RESULT ? undefined : current;
  });
</script>

<div role="status" aria-atomic="true" class={direct && "max-h-[max(6rem,20dvh)] overflow-y-auto overscroll-contain"}>
  {#if step}<BotStatusLine {bot} text={step.label} active={step.active} class="pb-2" />{/if}
</div>
{#if activity === bots.BotChatActivity.WAITING_FOR_WORKER && onchangeworker}
  <div class="pb-2 pl-9">
    <Button size="sm" variant="ghost" onclick={onchangeworker}>Change worker</Button>
    <p class="text-sm/6 text-zinc-600 dark:text-zinc-400">
      To use another worker for this message, stop this reply, change Runs on, then send the message again.
    </p>
  </div>
{/if}
{#if tasks.length}
  {#if tasks.length > 1}
    <p class="px-1 text-sm/5 font-medium text-muted tabular-nums sm:text-xs/5">{tasks.length} desktop tasks</p>
  {/if}
  <div class="max-h-[max(6rem,24dvh)] scroll-stable overflow-y-auto overscroll-contain px-1 pb-1">
    {#each tasks as turn, index (turn.threadId + ":" + turn.turnId)}
      <DesktopTaskStatus
        {turn}
        preview={previews.find((p) => p.threadId === turn.threadId && p.activity.turnId === turn.turnId)}
        taskNumber={tasks.length > 1 ? index + 1 : undefined}
      />
    {/each}
  </div>
{/if}
