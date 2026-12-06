<script lang="ts">
  import { bots } from "@canopy/contracts";
  import { botChatStep } from "@canopy/client-state/bot-chat-activity";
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

  const step = $derived(botChatStep(activity));
</script>

<div role="status" aria-atomic="true">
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
