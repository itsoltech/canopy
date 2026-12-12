<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { timestampMs } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { formatDuration } from "#lib/shared/format.ts";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import { forkable } from "../fork-point.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import type { TurnResult } from "../thread-state.svelte.ts";
  import ForkButton from "./ForkButton.svelte";
  import ReplyActions from "../saved/ReplyActions.svelte";
  import { useSavedReplies } from "../saved/saved-replies.svelte.ts";
  import MessageActionRow from "./MessageActionRow.svelte";

  /**
   * The quiet line under an ended turn (`t-quiet`: shown by a `data-shown` ancestor, see turn-reveal):
   * "Copy answer" (`answer`: the turn's last agent message), "Fork from here" (a new thread with the history up
   * to this ended turn) and how long the turn ran. Model, effort, permission mode and tokens are not repeated
   * per turn (the thread panel shows them). One line, so showing it moves nothing; on touch screens it stays visible.
   */
  let {
    turn,
    answer,
    class: className,
  }: { turn: ui.Turn; result?: TurnResult | undefined; answer: string; class?: ClassValue } = $props();

  const took = $derived(
    turn.startedAt && turn.completedAt ? timestampMs(turn.completedAt) - timestampMs(turn.startedAt) : undefined,
  );

  const directory = useThreadDirectory();
  const canFork = $derived(Boolean(directory.canFork && directory.currentId) && forkable(turn));
  const thread = $derived(directory.thread(directory.currentId));

  const itemId = $derived(
    answer && !turn.inherited && !turn.withdrawn && !turn.rewindId && !thread?.nodeId
      ? directory.replySource?.(turn.id)?.itemId
      : undefined,
  );

  const read = useSavedReplies();

  const saved = $derived(
    itemId &&
      read()?.data?.replies.some(
        (reply) => reply.threadId === thread?.id && reply.turnId === turn.id && reply.itemId === itemId,
      ),
  );
</script>

<div class={className} role="group" aria-label="Turn details" data-shown={saved || undefined}>
  {#if turn.status === "completed"}<span class="sr-only">Completed</span>{/if}
  <MessageActionRow class="-ml-2 sm:-ml-1.5">
    {#if answer}<CopyButton text={answer} label="Copy answer" />{/if}
    {#if canFork}<ForkButton threadId={directory.currentId} turnId={turn.id} />{/if}
    {#if took !== undefined && took >= 0}<span
        class="shrink-0 pl-1.5 text-zinc-500 tabular-nums dark:text-zinc-400"
        title="Time the turn ran">{formatDuration(took)}</span
      >{/if}
    {#if itemId && thread}<ReplyActions {thread} {turn} {itemId} class="ml-1" />{/if}
  </MessageActionRow>
</div>
