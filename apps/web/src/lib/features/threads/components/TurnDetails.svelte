<script lang="ts">
  import { PermissionMode, type ui } from "@canopy/contracts";
  import { supportsThreadPermission } from "@canopy/domain/harnesses";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { guideSuggestion } from "#lib/features/explore/guide-suggestion.svelte.ts";
  import TipMenu from "#lib/features/explore/TipMenu.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { timestampMs } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { formatDuration } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import { forkable } from "../fork-point.ts";
  import { ownerRequest, reusableMessage } from "../reuse-message.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import { useThreadPageActions } from "../thread-page-actions.svelte.ts";
  import type { TurnResult } from "../thread-state.svelte.ts";
  import { threadViews } from "../thread-views.ts";
  import ForkButton from "./ForkButton.svelte";
  import MessageActionRow from "./MessageActionRow.svelte";
  import DraftThreadSkill from "./DraftThreadSkill.svelte";
  import ReviewThreadSkill from "./ReviewThreadSkill.svelte";
  import UseAgainMenu from "./UseAgainMenu.svelte";
  import { skillRequestStart } from "../thread-skill.ts";
  import { useTurnFollowUps } from "../turn-follow-ups.svelte.ts";

  /**
   * The quiet line under an ended turn (`t-quiet`: shown by a `data-shown` ancestor, see turn-reveal):
   * "Copy answer" (`answer`: the turn's last agent message), "Fork from here" (a new thread with the history up
   * to this ended turn), reuse actions and how long the turn ran. Model, effort, permission mode and tokens are not repeated
   * per turn (the thread panel shows them). The first answer keeps its copy action visible even without hover.
   */
  let {
    turn,
    answer,
    answerId,
    hasReplies,
    class: className,
  }: {
    turn: ui.Turn;
    result?: TurnResult | undefined;
    answer: string;
    answerId?: string | undefined;
    hasReplies: boolean;
    class?: ClassValue;
  } = $props();

  const took = $derived(
    turn.startedAt && turn.completedAt ? timestampMs(turn.completedAt) - timestampMs(turn.startedAt) : undefined,
  );

  const directory = useThreadDirectory();
  const canFork = $derived(Boolean(directory.canFork && directory.currentId) && forkable(turn));
  const capabilities = useGatewayCapabilities();
  const settings = useSettings();
  const overview = useOverview();
  const actions = useThreadPageActions();
  const thread = $derived(directory.thread(directory.currentId));
  const latest = $derived(directory.latestTurnId === turn.id);

  const firstAnswer = $derived.by(() => {
    if (!answer.trim() || turn.inherited || turn.rewindId || turn.shellCommand || turn.status !== "completed")
      return false;

    if (turn.ordinal === 1) return true;

    // The first request may have failed. A partial history cannot identify the first successful turn.
    const view = threadViews.peek(directory.currentId)?.view;

    if (!view || view.hasMore) return false;

    return (
      view.ownTurns.find(
        (entry) => !entry.withdrawn && !entry.rewindId && !entry.shellCommand && entry.status === "completed",
      )?.id === turn.id
    );
  });

  const ownAnswer = $derived(
    answerId &&
      answer.trim() &&
      ownerRequest(turn) &&
      !directory.readOnly &&
      thread?.runtime === "worker" &&
      thread.id === directory.currentId &&
      !thread.spawnedByAgent &&
      thread.interactionRoute !== "parent" &&
      thread.status !== "archived" &&
      thread.import?.mode !== "history",
  );

  const skills = $derived(
    ownAnswer &&
      capabilities?.methods?.includes("GetAgentEnvironment") &&
      capabilities.methods.includes("SaveLibrarySkill"),
  );

  const review = $derived(skills && turn.messageText.startsWith(skillRequestStart));

  const reusable = $derived(
    ownAnswer &&
      !review &&
      thread &&
      !thread.rewindPending &&
      settings.loaded &&
      settings.moduleEnabled("threads") &&
      capabilities?.verified &&
      capabilities.state === "ready" &&
      capabilities.clientPreferencesScope &&
      actions?.canReuseMessage(turn.id),
  );

  const prompt = $derived(reusable ? reusableMessage(turn) : undefined);

  const canDraft = $derived(
    skills &&
      latest &&
      thread &&
      !thread.sandboxProfile &&
      supportsThreadPermission(thread.provider, PermissionMode.READ_ONLY),
  );

  const canAsk = $derived(
    !!(
      canDraft &&
      reusable &&
      thread &&
      overview.worker(thread.workerId)?.online &&
      answerId &&
      directory.canReply?.(answerId) &&
      !directory.replySuggestions?.sending
    ),
  );

  const followUps = useTurnFollowUps();
  let skill = $state<DraftThreadSkill>();

  const next = $derived(
    answerId && !hasReplies && latest && settings.tipsEnabled
      ? followUps?.offer(turn, answerId, answer, canAsk ? () => skill?.show(true) : undefined)
      : undefined,
  );
</script>

<div
  class={className}
  role="group"
  aria-label="Turn details"
  data-shown={firstAnswer || review || (latest && (prompt || canAsk) ? true : undefined)}
>
  {#if turn.status === "completed"}<span class="sr-only">Completed</span>{/if}
  <MessageActionRow class="-ml-2 sm:-ml-1.5">
    {#if answer}<CopyButton text={answer} label="Copy answer" showLabel={firstAnswer} />{/if}
    {#if canFork}<ForkButton threadId={directory.currentId} turnId={turn.id} />{/if}
    {#if review}
      <ReviewThreadSkill {answer} />
    {:else}
      {#if canDraft}<DraftThreadSkill bind:this={skill} available={canAsk} />{/if}
      {#if thread && actions && (prompt || canAsk)}
        <UseAgainMenu
          {thread}
          turnId={turn.id}
          {actions}
          {prompt}
          onskill={canAsk ? () => skill?.show() : undefined}
          frequency={next?.kind === "weekly" ? "weekly" : "daily"}
        />
      {/if}
    {/if}
    {#if took !== undefined && took >= 0}<span
        class="shrink-0 pl-1.5 text-zinc-500 tabular-nums dark:text-zinc-400"
        title="Time the turn ran">{formatDuration(took)}</span
      >{/if}
  </MessageActionRow>
</div>
{#if next}
  <div
    class="flex min-w-0 items-center gap-1 pt-1 pointer-coarse:gap-2 pointer-coarse:py-2"
    role="group"
    aria-label="Suggested next step"
    data-quote-skip
    {@attach guideSuggestion(directory.currentId, turn.id, next.kind, next.label)}
  >
    <div class="min-w-0">
      <Button data-guide="draft-next" size="sm" class="max-w-full" onclick={() => next?.open()}>
        <span class="min-w-0 text-left wrap-anywhere whitespace-normal">{next.label}</span>
      </Button>
    </div>
    <TipMenu onhide={next.dismiss} />
  </div>
{/if}
