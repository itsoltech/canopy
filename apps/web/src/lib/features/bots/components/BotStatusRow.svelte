<script lang="ts">
  import { bots } from "@canopy/contracts";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import { rise } from "#lib/shared/ui/motion.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import BotAvatar from "./BotAvatar.svelte";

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
  {#if text}
    <div class="flex items-center gap-2 pb-2">
      <BotAvatar participant={bot} size="sm" alive={false} />
      <p class="min-w-0 text-base/6 wrap-anywhere text-zinc-600 sm:text-sm/6 dark:text-zinc-400">
        <span class="sr-only">{bot.name}: </span>
        {#key text}
          <span class="inline-block" in:rise>{text}</span>
        {/key}
      </p>
    </div>
  {/if}
</div>
{#if activity === bots.BotChatActivity.WAITING_FOR_WORKER && onchangeworker}
  <div class="pb-2 pl-9">
    <Button size="sm" variant="ghost" onclick={onchangeworker}>Change worker</Button>
    <p class="text-sm/6 text-zinc-600 dark:text-zinc-400">
      To use another worker for this message, stop this reply, change Runs on, then send the message again.
    </p>
  </div>
{/if}
