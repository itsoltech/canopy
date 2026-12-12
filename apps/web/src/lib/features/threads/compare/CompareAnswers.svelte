<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import AnswerColumn from "./AnswerColumn.svelte";
  import AnswerPicker from "./AnswerPicker.svelte";
  import Criteria from "./Criteria.svelte";
  import { Comparison } from "./comparison.svelte.ts";
  import { sides, type Review, type Side } from "./reviews.ts";

  let {
    projectId,
    initial,
    save,
    class: className,
  }: {
    projectId: string;
    initial: Review;
    save: (entry: Review) => boolean;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const comparison = untrack(() => new Comparison(projectId, overview, initial, save));

  onMount(() => comparison.connect());

  const options = sides.map((value) => ({ value, label: `Answer ${value}` }));
  let shown = $state(untrack(() => initial.choice || (initial.B.threadId ? "A" : "B")));
  let picker = $state<Side>();
  const chosen = $derived(comparison.ready ? comparison.review.choice : "");
  const source = $derived(chosen ? comparison.loaded(chosen)?.thread : undefined);
  const thread = $derived(source && overview.liveThread(source));

  const readOnly = $derived(
    thread && (thread.status === "archived" || thread.status === "failed" || thread.worktree?.removedAt),
  );
</script>

<div class={["@container flex min-h-0 flex-col", className]}>
  <div class="flex items-center justify-center py-2 @3xl:hidden">
    <SegmentedChoice label="Show answer" {options} bind:value={shown} />
  </div>
  <div
    class="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 border-y border-divider @3xl:grid-cols-2 @3xl:divide-x @3xl:divide-divider"
  >
    {#each sides as side (side)}
      <AnswerColumn
        {comparison}
        {side}
        pick={() => (picker = side)}
        class={shown === side ? "flex" : "hidden @3xl:flex"}
      />
    {/each}
  </div>
  {#if !comparison.saved}
    <Alert tone="warning" banner>Could not save this comparison. Allow browser storage to keep it in this tab.</Alert>
  {/if}
  {#if comparison.ready}
    <div class="grid min-w-0 px-4 sm:px-6">
      <Criteria {comparison} />
      <div class="flex min-h-14 items-center justify-between gap-3 border-t border-divider py-2">
        <p role="status" class="min-w-0 text-sm/5 text-zinc-600 sm:text-(length:--type-compact)/5 dark:text-zinc-400">
          {#if chosen}You chose {chosen}.
          {/if}
          {#if readOnly}This thread is read-only.{:else if comparison.saved}This comparison stays in this tab.{/if}
        </p>
        {#if chosen}
          <Button
            variant="primary"
            disabled={!!comparison.checking}
            onclick={() => chosen && comparison.choose(chosen, true)}
          >
            {readOnly ? `Open thread ${chosen}` : `Continue in ${chosen}`}
          </Button>
        {/if}
      </div>
    </div>
  {/if}
  {#if picker}
    <AnswerPicker {comparison} side={picker} onclose={() => (picker = undefined)} />
  {/if}
</div>
