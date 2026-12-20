<script lang="ts">
  import type { Provider, ui } from "@canopy/contracts";
  import { formatElapsed, goalHeading, goalNotes } from "@canopy/client-state/goal-display";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import ComposerPanelBody from "../threads/components/ComposerPanelBody.svelte";
  import ComposerPanelHeader from "../threads/components/ComposerPanelHeader.svelte";
  import { setGoal } from "./api.ts";
  import GoalStats from "./GoalStats.svelte";
  import { goalActions, isFinishedGoal, type GoalAction } from "./goals.ts";

  /**
   * Opening the goal replaces its preview with usage and reveals the full objective.
   * In the compact composer the bar can open independently. The harness confirms
   * each command in its next report, after the gateway returns the requested state.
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
  const { icon, tone, label: status } = $derived(goalHeading(goal));
  const availableActions = $derived(goalActions(goal.status));
  const finished = $derived(isFinishedGoal(goal.status));

  let open = $state(false);
  let peek = $state(false);
  const expanded = $derived(compact ? peek : open);
  let clearTarget = $state<string>();
  const confirming = $derived(clearTarget === goal.id && availableActions.clear);
  let busy = $state<GoalAction>();
  let error = $state<string>();
  const { problem, reason, check } = $derived(goalNotes(goal, error));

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
      clearTarget = undefined;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The change failed";
    } finally {
      busy = undefined;
    }
  }
</script>

{#snippet elapsed()}
  <span
    class="flex items-center gap-1 text-(length:--type-compact)/5 whitespace-nowrap text-zinc-600 tabular-nums sm:text-xs/5 dark:text-zinc-400"
  >
    <Icon name="clock" size="sm" tone="inherit" />
    {formatElapsed(goal.timeUsedSeconds)}
  </span>
{/snippet}

<section data-keeps-compact aria-label="Goal" class="@container/goal min-w-0">
  <ComposerPanelHeader
    {expanded}
    controls="{id}-details"
    onclick={(wasExpanded) => {
      if (compact) peek = !wasExpanded;
      else open = !wasExpanded;
    }}
  >
    {#snippet children()}
      <span class="flex min-w-0 flex-1 items-center gap-3">
        <span class={["min-w-0 font-medium", textTones[tone]]} aria-live="polite">
          {#key status}
            <span class="flex items-center gap-1.5" in:swap>
              <Icon name={icon} size="md" tone="inherit" />
              {status}
            </span>
          {/key}
        </span>
        {#if expanded}
          <GoalStats {goal} {provider} class="@max-2xl/goal:hidden" />
        {:else}
          <span class="min-w-0 flex-1 truncate text-zinc-800 @max-[30rem]/goal:sr-only dark:text-zinc-200"
            >{goal.objective}</span
          >
        {/if}
        {#if goal.timeUsedSeconds > 0n}
          <span
            class={[
              "ml-auto shrink-0",
              confirming ? "@max-lg/goal:hidden" : "@max-[21rem]/goal:hidden",
              !expanded && "@min-[30rem]/goal:hidden",
            ]}
          >
            {@render elapsed()}
          </span>
        {/if}
      </span>
    {/snippet}
    {#snippet actions()}
      {#if confirming}
        <Button size="sm" variant="danger" {disabled} loading={busy === "clear"} onclick={() => act("clear")}>
          <span>Clear <span class="@max-xs/goal:sr-only">goal</span></span>
        </Button>
        <Button size="sm" variant="ghost" disabled={Boolean(busy)} onclick={() => (clearTarget = undefined)}
          >Keep</Button
        >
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
            label="Clear the goal"
            disabled={disabled || Boolean(busy)}
            onclick={() => (clearTarget = goal.id)}
          />
        {:else if finished && ondismiss}
          <IconButton icon="x-mark" size="sm" label="Dismiss goal" onclick={ondismiss} />
        {/if}
      {/if}
    {/snippet}
  </ComposerPanelHeader>
  {#if problem}
    <p
      class="max-h-[16dvh] overflow-y-auto overscroll-contain px-3 pb-2 text-sm/5 wrap-anywhere text-rose-700 sm:text-xs/5 dark:text-rose-400"
      role="alert"
    >
      {problem}
    </p>
  {/if}
  {#if reason && (expanded || !compact)}
    <p
      class={[
        "px-3 pb-2 text-sm/5 text-pretty wrap-anywhere text-zinc-600 sm:text-xs/5 dark:text-zinc-400",
        expanded ? "max-h-[16dvh] overflow-y-auto overscroll-contain" : "line-clamp-2",
      ]}
    >
      {reason}
    </p>
  {/if}
  <ComposerPanelBody id="{id}-details" open={expanded} scrollClass="max-h-[min(32dvh,20rem)]">
    <div class="grid grid-cols-1 gap-2 px-3 pt-1 pb-3">
      <p class="text-base/6 wrap-anywhere whitespace-pre-wrap text-zinc-950 sm:text-sm/6 dark:text-white">
        {goal.objective}
      </p>
      {#if check}
        <p class="text-sm/5 text-pretty wrap-anywhere text-zinc-600 dark:text-zinc-400">
          <span class="font-medium text-zinc-700 dark:text-zinc-300">Latest check:</span>
          {check}
        </p>
      {/if}
      <GoalStats {goal} {provider} class="@2xl/goal:hidden">
        {#if goal.timeUsedSeconds > 0n}
          <span class={confirming ? "@lg/goal:hidden" : "@min-[21rem]/goal:hidden"}>{@render elapsed()}</span>
        {/if}
      </GoalStats>
    </div>
  </ComposerPanelBody>
</section>
