<script lang="ts">
  import type { Provider, ui } from "@canopy/contracts";
  import { formatCount } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import ComposerPanelBody from "../threads/components/ComposerPanelBody.svelte";
  import ComposerPanelHeader from "../threads/components/ComposerPanelHeader.svelte";
  import { setGoal } from "./api.ts";
  import GoalStats from "./GoalStats.svelte";
  import { formatElapsed, goalActions, goalLook, goalPending, isFinishedGoal, type GoalAction } from "./goals.ts";

  /**
   * The thread's goal above the composer: objective, status and usage in one line that unfolds into the
   * details (whole objective, the harness's last verdict, tokens, time, turns or checks). Pause, resume
   * and clear (asks once more); an achieved goal can be dismissed. The harness confirms a decision
   * with its next report, until then the status says what it waits for. `onchange` gets the goal the
   * gateway returned, before the stream brings it.
   */
  let {
    goal,
    provider,
    threadId,
    disabled = false,
    onchange,
    ondismiss,
    compact = false,
  }: {
    goal: ui.Goal;
    provider: Provider;
    threadId: string;
    disabled?: boolean;
    onchange?: ((goal: ui.Goal) => void) | undefined;
    ondismiss?: (() => void) | undefined;
    compact?: boolean;
  } = $props();

  const id = $props.id();
  const look = $derived(goalLook(goal.status));
  const pending = $derived(goalPending(goal));
  const availableActions = $derived(goalActions(goal.status));
  const finished = $derived(isFinishedGoal(goal.status));

  const usage = $derived(
    [
      goal.tokensUsed > 0n || goal.tokenBudget > 0n
        ? `${formatCount(goal.tokensUsed)}${goal.tokenBudget > 0n ? ` / ${formatCount(goal.tokenBudget)}` : ""} tokens`
        : "",
      goal.timeUsedSeconds > 0n ? formatElapsed(goal.timeUsedSeconds) : "",
    ]
      .filter(Boolean)
      .join(" · "),
  );

  // The harness's verdict matters once it stopped working on the goal (achieved, blocked, a limit).
  const reason = $derived(goal.status !== "active" && goal.status !== "paused" ? goal.lastReason : "");

  let open = $state(false);
  let peek = $state(false);
  const expanded = $derived(compact ? peek : open);
  let confirming = $state(false);
  let busy = $state<GoalAction>();
  let error = $state<string>();

  $effect.pre(() => {
    if (compact || !peek) return;

    open = true;
    peek = false;
  });

  async function act(action: Exclude<GoalAction, "set">) {
    busy = action;
    error = undefined;

    try {
      const updated = await setGoal(threadId, action);

      if (updated) onchange?.(updated);
      confirming = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The change failed";
    } finally {
      busy = undefined;
    }
  }
</script>

<section data-keeps-compact aria-labelledby="{id}-label" class="min-w-0">
  <ComposerPanelHeader
    {expanded}
    controls="{id}-details"
    onclick={(wasExpanded) => {
      if (compact) peek = !wasExpanded;
      else open = !wasExpanded;
    }}
  >
    {#snippet children()}
      <Icon name={look.icon} size="sm" class={textTones[look.tone]} />
      <span id="{id}-label" class="sr-only">Goal</span>
      <span class="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-200">{goal.objective}</span>
      <span
        class={["flex shrink-0 items-center gap-1.5 text-sm/5 whitespace-nowrap sm:text-xs/5", textTones[look.tone]]}
      >
        {#key pending ?? look.label}<span class="flex items-center gap-1.5" in:swap
            ><StatusDot tone={look.tone} active={look.active && !pending} />{pending ?? look.label}</span
          >{/key}
      </span>
      {#if usage}<span
          class="shrink-0 text-sm/5 text-zinc-500 tabular-nums max-sm:hidden sm:text-xs/5 dark:text-zinc-400"
          >{usage}</span
        >{/if}
    {/snippet}
    {#snippet actions()}
      {#if confirming}
        <Button size="sm" variant="danger" loading={busy === "clear"} onclick={() => act("clear")}>Clear goal</Button>
        <Button size="sm" variant="ghost" disabled={Boolean(busy)} onclick={() => (confirming = false)}>Keep</Button>
      {:else}
        {#if availableActions.pause}
          <IconButton
            icon="pause"
            size="sm"
            label="Pause the goal"
            disabled={disabled || Boolean(busy)}
            aria-busy={busy === "pause" || undefined}
            onclick={() => act("pause")}
          />
        {:else if availableActions.resume}
          <IconButton
            icon="play"
            size="sm"
            label="Resume the goal"
            disabled={disabled || Boolean(busy)}
            aria-busy={busy === "resume" || undefined}
            onclick={() => act("resume")}
          />
        {/if}
        {#if availableActions.clear}
          <IconButton
            icon="x-mark"
            size="sm"
            label="Clear the goal…"
            disabled={disabled || Boolean(busy)}
            onclick={() => (confirming = true)}
          />
        {:else if finished && ondismiss}
          <IconButton icon="x-mark" size="sm" label="Dismiss" onclick={ondismiss} />
        {/if}
      {/if}
    {/snippet}
  </ComposerPanelHeader>
  {#if reason && !expanded && !compact}
    <p class="line-clamp-2 px-3 pb-2 text-sm/5 text-pretty text-zinc-600 sm:text-xs/5 dark:text-zinc-400">{reason}</p>
  {/if}
  <!-- This tab's failed call, else the worker's (Goal.error: the last goal command did not reach the harness). -->
  {#if error || goal.error}<p class="px-3 pb-2 text-sm/5 text-rose-700 sm:text-xs/5 dark:text-rose-400" role="alert">
      {error ?? goal.error}
    </p>{/if}
  <ComposerPanelBody id="{id}-details" open={expanded}>
    <div class="grid gap-3 px-3 pt-2.5 pb-3">
      <p class="text-base/6 break-words whitespace-pre-wrap text-zinc-950 sm:text-sm/6 dark:text-white">
        {goal.objective}
      </p>
      {#if goal.lastReason}
        <p class="text-sm/5 text-pretty text-zinc-600 dark:text-zinc-400">
          <span class="font-medium text-zinc-700 dark:text-zinc-300">Latest check:</span>
          {goal.lastReason}
        </p>
      {/if}
      <GoalStats {goal} {provider} />
    </div>
  </ComposerPanelBody>
</section>
