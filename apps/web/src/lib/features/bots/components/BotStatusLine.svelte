<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { focusedAnimation } from "#lib/shared/activity.ts";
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
          <span class="status-shimmer" aria-hidden="true" {@attach focusedAnimation}>
            <span class="status-shimmer-sweep"><span class="status-shimmer-ink">{text}</span></span>
          </span>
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
      position: absolute;
      inset: 0;
      display: block;
      overflow: hidden;
      pointer-events: none;
    }

    :global(:where(html[data-motion="full"])) .status-shimmer:global([data-motion-unfocused="true"]) {
      display: none;
    }

    :global(:where(html[data-motion="full"])) .status-shimmer-sweep {
      position: absolute;
      inset-block: 0;
      left: -20%;
      width: 40%;
      /* Static diagonal mask moves with transform; counter-motion keeps the gradient text locked in place. */
      mask-image: linear-gradient(
        115deg,
        transparent 15%,
        rgb(0 0 0 / 35%) 35%,
        black 50%,
        rgb(0 0 0 / 35%) 65%,
        transparent 85%
      );
      animation: status-shimmer-sweep var(--duration-shimmer) var(--ease-linear) infinite;
    }

    :global(:where(html[data-motion="full"])) .status-shimmer-ink {
      position: relative;
      left: 50%;
      display: block;
      width: 250%;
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
      animation: status-shimmer-ink var(--duration-shimmer) var(--ease-linear) infinite;
    }
  }

  @keyframes status-shimmer-sweep {
    to {
      transform: translateX(500%);
    }
  }

  @keyframes status-shimmer-ink {
    to {
      transform: translateX(-200%);
    }
  }
</style>
