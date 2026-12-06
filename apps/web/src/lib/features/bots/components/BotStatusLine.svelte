<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { runningAnimation } from "#lib/shared/activity.ts";
  import { botTextTone } from "../mascot.ts";
  import type { MascotState } from "../behaviour.ts";
  import BotAvatar from "./BotAvatar.svelte";

  /**
   * What a bot is doing now, beside its avatar: under a direct chat and for each bot working in a room.
   * `named` shows the name where several bots share the conversation; otherwise only screen readers get it.
   * With `state` the mascot acts it out; without it the avatar stays still (a header already shows the live one).
   * `active` gives the label a travelling highlight while work is under way.
   * The caller owns the live region.
   */
  let {
    bot,
    text,
    state,
    active = false,
    named = false,
    class: className,
  }: {
    bot: ParticipantView;
    text: string;
    state?: MascotState | undefined;
    active?: boolean;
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
      <span class="relative inline-block max-w-full" in:rise>
        {text}
        {#if active}
          <span class="status-shimmer" aria-hidden="true" {@attach runningAnimation}>{text}</span>
        {/if}
      </span>
    {/key}
  </p>
</div>

<style>
  .status-shimmer {
    display: none;
  }

  @media (prefers-reduced-motion: no-preference) and (forced-colors: none) {
    :global(:where(html[data-motion="full"])) .status-shimmer {
      display: block;
      position: absolute;
      inset: 0;
      pointer-events: none;

      /* Organic shimmer's diagonal mask sweeps over the ink without moving the label. */
      background:
        radial-gradient(ellipse at 18% 0%, light-dark(var(--color-sky-800), var(--color-sky-300)), transparent 65%),
        radial-gradient(
          ellipse at 82% 100%,
          light-dark(var(--color-violet-800), var(--color-violet-300)),
          transparent 65%
        ),
        light-dark(var(--color-zinc-950), var(--color-zinc-100));
      background-clip: text;
      color: transparent;
      mask-image: linear-gradient(
        115deg,
        transparent 38%,
        rgb(0 0 0 / 35%) 45%,
        black 50%,
        rgb(0 0 0 / 35%) 55%,
        transparent 62%
      );
      mask-size: 280% 100%;
      mask-repeat: no-repeat;
      mask-position: 100% 0;
      animation: status-shimmer-sweep var(--duration-shimmer) var(--ease-linear) infinite;
    }
  }

  @keyframes status-shimmer-sweep {
    to {
      mask-position: 0 0;
    }
  }
</style>
