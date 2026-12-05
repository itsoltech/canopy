<script lang="ts">
  import { bots } from "@canopy/contracts";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import Button from "#lib/shared/ui/Button.svelte";
  import BotStatusLine from "./BotStatusLine.svelte";

  let {
    bot,
    activity,
    onchangeworker,
  }: {
    bot: ParticipantView;
    activity?: bots.BotChatActivity | undefined;
    onchangeworker?: (() => void) | undefined;
  } = $props();

  const labels: Partial<Record<bots.BotChatActivity, string>> = {
    [bots.BotChatActivity.WORKING]: "Working…",
    [bots.BotChatActivity.TYPING]: "Typing…",
    [bots.BotChatActivity.WAITING_FOR_THREAD_RESULT]: "Waiting for a thread result",
    [bots.BotChatActivity.WAITING_FOR_YOU]: "Waiting for you",
    [bots.BotChatActivity.WAITING_FOR_WORKER]: "Waiting for a worker",
  };

  const text = $derived(activity === undefined ? undefined : labels[activity]);
</script>

<div role="status" aria-atomic="true">
  {#if text}<BotStatusLine {bot} {text} class="pb-2" />{/if}
</div>
{#if activity === bots.BotChatActivity.WAITING_FOR_WORKER && onchangeworker}
  <div class="pb-2 pl-9">
    <Button size="sm" variant="ghost" onclick={onchangeworker}>Change worker</Button>
    <p class="text-sm/6 text-zinc-600 dark:text-zinc-400">
      To use another worker for this message, stop this reply, change Runs on, then send the message again.
    </p>
  </div>
{/if}
