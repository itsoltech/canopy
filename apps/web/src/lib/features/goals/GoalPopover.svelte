<script lang="ts">
  import type { Provider, ui } from "@canopy/contracts";
  import { formatCount } from "#lib/shared/format.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import SwapText from "#lib/shared/ui/SwapText.svelte";
  import { setGoal } from "./api.ts";
  import GoalBudgetPicker from "./GoalBudgetPicker.svelte";
  import GoalObjectiveEditor from "./GoalObjectiveEditor.svelte";
  import { budgetTokens, isFinishedGoal, takesTokenBudget } from "./goals.ts";

  /**
   * Sets the thread's goal in a popover on the composer's top edge, as wide as the composer (a bottom sheet on
   * phones): what has to be true when the agent is done and, for Codex, an optional token budget (Claude
   * Code's `/goal` has none). The thread stays in view. Escape or a click outside closes it and keeps the draft
   * for the next opening; a stored goal clears it. A new goal replaces the open one. `onset` gets the goal the
   * gateway stored.
   */
  let {
    open = $bindable(false),
    anchor,
    threadId,
    provider,
    current,
    onset,
  }: {
    open?: boolean;
    /** The composer: the popover sits on its top edge and takes its width. */
    anchor: HTMLElement | undefined;
    threadId: string;
    provider: Provider;
    current: ui.Goal | undefined;
    onset?: ((goal: ui.Goal) => void) | undefined;
  } = $props();

  const budgeted = $derived(takesTokenBudget(provider));
  const replacing = $derived(current && !isFinishedGoal(current.status) ? current : undefined);

  let objective = $state("");
  let choice = $state("none");
  let custom = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<string>();
  const tokens = $derived(budgeted ? budgetTokens({ choice, custom }) : 0);
  const blocked = $derived(!objective.trim() || tokens === undefined);

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if (blocked || busy) return;
    busy = true;
    error = undefined;

    try {
      const goal = await setGoal(threadId, "set", {
        objective: objective.trim(),
        ...(tokens && { tokenBudget: tokens }),
      });

      if (goal) onset?.(goal);
      objective = "";
      choice = "none";
      custom = null;
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Setting the goal failed";
    } finally {
      busy = false;
    }
  }
</script>

<Popover
  bind:open
  {anchor}
  label={replacing ? "Replace the goal" : "Set a goal"}
  placement="top-start"
  offset={8}
  sheet
  morph={false}
  class="w-(--float-anchor-width) max-w-[calc(100vw-1rem)]"
>
  <form class="grid" onsubmit={submit} novalidate>
    {#if replacing}
      <p class="truncate border-b border-divider px-4 py-2 text-sm/5 text-zinc-600 dark:text-zinc-400">
        Replaces <span class="text-ink">“{replacing.objective}”</span>
      </p>
    {/if}
    <GoalObjectiveEditor bind:value={objective} />
    {#if budgeted}
      <div class="border-t border-divider px-4 py-3">
        <GoalBudgetPicker bind:choice bind:custom invalid={tokens === undefined} />
      </div>
    {/if}
    {#if error}<Alert tone="error" class="mx-4 mb-3">{error}</Alert>{/if}
    <div
      class="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-divider bg-panel/50 px-4 py-3 max-sm:flex-col max-sm:items-stretch"
    >
      <p class="min-w-0 flex-1 text-sm/5 text-pretty text-zinc-600 dark:text-zinc-400">
        {#if !budgeted}Claude checks the goal after each turn and keeps working until it is met.
        {:else if tokens === undefined}Codex keeps starting turns on its own until the goal is met, it is blocked or it
          has used the budget you enter.
        {:else if tokens > 0}Codex keeps starting turns on its own until the goal is met, it is blocked or it has used
          <SwapText
            class="inline-grid align-bottom font-medium text-ink"
            text="{formatCount(tokens)} tokens"
            rank={tokens}
          />.
        {:else}Codex keeps starting turns on its own until the goal is met or it is blocked.{/if}
      </p>
      <div class="flex shrink-0 gap-2 max-sm:flex-col-reverse">
        <Button onclick={() => (open = false)}>Cancel</Button>
        <Button type="submit" variant="primary" icon="flag" loading={busy} disabled={blocked}
          >{replacing ? "Replace goal" : "Set goal"}</Button
        >
      </div>
    </div>
  </form>
</Popover>
