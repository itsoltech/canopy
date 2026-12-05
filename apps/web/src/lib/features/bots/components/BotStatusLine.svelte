<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { botTextTone } from "../mascot.ts";
  import type { MascotState } from "../behaviour.ts";
  import BotAvatar from "./BotAvatar.svelte";

  /**
   * What a bot is doing now, beside its avatar: under a direct chat and for each bot working in a room.
   * `named` shows the name where several bots share the conversation; otherwise only screen readers get it.
   * With `state` the mascot acts it out; without it the avatar stays still (a header already shows the live one).
   * The caller owns the live region.
   */
  let {
    bot,
    text,
    state,
    named = false,
    class: className,
  }: {
    bot: ParticipantView;
    text: string;
    state?: MascotState | undefined;
    named?: boolean;
    class?: ClassValue;
  } = $props();
</script>

<div class={["flex min-w-0 items-center gap-2", className]}>
  <BotAvatar participant={bot} size="sm" alive={state !== undefined} state={state ?? "idle"} />
  <p class="min-w-0 text-base/6 wrap-anywhere text-zinc-600 sm:text-sm/6 dark:text-zinc-400">
    {#if named}
      <span class={["font-medium", botTextTone(bot)]} style:--bot-color={bot.color}>{bot.name}</span>
    {:else}
      <span class="sr-only">{bot.name}: </span>
    {/if}
    {#key text}
      <span class="inline-block" in:rise>{text}</span>
    {/key}
  </p>
</div>
