<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ConversationHandlers } from "../actions.ts";
  import type { ConversationView, ParticipantView } from "@canopy/domain/bot-chat";
  import AvatarStack from "./AvatarStack.svelte";
  import ConversationRow from "./ConversationRow.svelte";

  /** A group chat (you and several bots) or a watched bot ⇄ bot chat in the Bots list. */
  let {
    conversation,
    href,
    current = false,
    class: className,
    ...handlers
  }: {
    conversation: ConversationView;
    href: string;
    current?: boolean;
    class?: ClassValue;
  } & ConversationHandlers = $props();

  // A one-bot room still has two participants: its owner and the bot.
  const owner: ParticipantView = { id: "me", kind: "user", name: "You" };

  const participants = $derived(
    conversation.kind === "group" && conversation.bots.length === 1 ? [...conversation.bots, owner] : conversation.bots,
  );
</script>

<ConversationRow {conversation} {href} {current} class={className} {...handlers}>
  {#snippet avatar()}
    <AvatarStack {participants} layout="square" />
  {/snippet}
</ConversationRow>
