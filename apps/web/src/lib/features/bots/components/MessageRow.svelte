<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { botTextTone } from "../mascot.ts";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import BotAvatar from "./BotAvatar.svelte";
  import type { MascotState } from "../behaviour.ts";

  /**
   * Layout of one entry from a participant: a gutter with the sender's avatar (only beside the last
   * entry of a run, so the column stays aligned), the sender's name in their colour above the first
   * one, and the content. `end` puts it on the right; your own entries have no avatar. Without `gutter` (a 1:1
   * chat: who speaks is never in doubt) there is no avatar column at all.
   */
  let {
    sender,
    side = "start",
    mine = false,
    showAvatar = true,
    avatarAlign = "center",
    showName = false,
    gutter = true,
    state = "idle",
    event,
    before,
    children,
    after,
    class: className,
  }: {
    sender: ParticipantView | undefined;
    side?: "start" | "end";
    mine?: boolean;
    showAvatar?: boolean;
    avatarAlign?: "center" | "bottom";
    showName?: boolean;
    gutter?: boolean;
    state?: MascotState;
    event?: unknown;
    before?: Snippet;
    children: Snippet;
    after?: Snippet;
    class?: ClassValue;
  } = $props();

  const end = $derived(side === "end");
  const align = $derived(end ? "items-end" : "items-start");
</script>

<div class={["flex min-w-0 flex-col gap-1", align, !mine && gutter && (end ? "pe-9" : "ps-9"), className]}>
  {#if showName && sender}
    <p
      class={[
        "max-w-full px-3 text-sm/5 font-medium wrap-anywhere sm:text-xs/5",
        sender.kind === "bot" ? botTextTone(sender) : "text-zinc-500 dark:text-zinc-400",
      ]}
      style:--bot-color={sender.color}
    >
      {sender.name}
    </p>
  {/if}
  {@render before?.()}
  <div class={["relative flex min-w-0 flex-col self-stretch", align]}>
    {#if !mine && gutter && showAvatar && sender}
      <span
        class={[
          "absolute flex w-7",
          avatarAlign === "bottom" ? "bottom-0" : "inset-y-0 items-center",
          end ? "-end-9" : "-start-9",
        ]}
      >
        <BotAvatar participant={sender} size="sm" {state} {event} />
      </span>
    {/if}
    {@render children()}
  </div>
  {@render after?.()}
</div>
