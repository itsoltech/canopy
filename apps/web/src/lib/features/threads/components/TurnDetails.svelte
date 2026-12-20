<script lang="ts">
  import { PermissionMode, type ui } from "@canopy/contracts";
  import { supportsThreadPermission } from "@canopy/domain/harnesses";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { timestampMs } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { formatDuration } from "#lib/shared/format.ts";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import { forkable } from "../fork-point.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import type { TurnResult } from "../thread-state.svelte.ts";
  import ForkButton from "./ForkButton.svelte";
  import MessageActionRow from "./MessageActionRow.svelte";
  import DraftThreadSkill from "./DraftThreadSkill.svelte";
  import ReviewThreadSkill from "./ReviewThreadSkill.svelte";
  import { skillRequestStart } from "../thread-skill.ts";

  /**
   * The quiet line under an ended turn (`t-quiet`: shown by a `data-shown` ancestor, see turn-reveal):
   * "Copy answer" (`answer`: the turn's last agent message), "Fork from here" (a new thread with the history up
   * to this ended turn), the skill action and how long the turn ran. Model, effort, permission mode and tokens are not repeated
   * per turn (the thread panel shows them). One line, so showing it moves nothing; on touch screens it stays visible.
   */
  let {
    turn,
    answer,
    answerId,
    class: className,
  }: {
    turn: ui.Turn;
    result?: TurnResult | undefined;
    answer: string;
    answerId?: string | undefined;
    class?: ClassValue;
  } = $props();

  const took = $derived(
    turn.startedAt && turn.completedAt ? timestampMs(turn.completedAt) - timestampMs(turn.startedAt) : undefined,
  );

  const directory = useThreadDirectory();
  const canFork = $derived(Boolean(directory.canFork && directory.currentId) && forkable(turn));
  const capabilities = useGatewayCapabilities();
  const thread = $derived(directory.thread(directory.currentId));

  const skills = $derived(
    answerId &&
      answer &&
      !turn.inherited &&
      !turn.rewindId &&
      !directory.readOnly &&
      thread?.runtime === "worker" &&
      thread.status !== "archived" &&
      thread.import?.mode !== "history" &&
      capabilities?.methods?.includes("GetAgentEnvironment") &&
      capabilities.methods.includes("SaveLibrarySkill"),
  );

  const review = $derived(skills && !turn.sourceKind && turn.messageText.startsWith(skillRequestStart));

  const canDraft = $derived(
    skills &&
      directory.latestTurnId === turn.id &&
      thread &&
      !thread.sandboxProfile &&
      supportsThreadPermission(thread.provider, PermissionMode.READ_ONLY),
  );
</script>

<div class={className} role="group" aria-label="Turn details" data-shown={review || undefined}>
  {#if turn.status === "completed"}<span class="sr-only">Completed</span>{/if}
  <MessageActionRow class="-ml-2 sm:-ml-1.5">
    {#if answer}<CopyButton text={answer} label="Copy answer" />{/if}
    {#if canFork}<ForkButton threadId={directory.currentId} turnId={turn.id} />{/if}
    {#if review}
      <ReviewThreadSkill {answer} />
    {:else if canDraft && answerId}
      <DraftThreadSkill {answerId} />
    {/if}
    {#if took !== undefined && took >= 0}<span
        class="shrink-0 pl-1.5 text-zinc-500 tabular-nums dark:text-zinc-400"
        title="Time the turn ran">{formatDuration(took)}</span
      >{/if}
  </MessageActionRow>
</div>
