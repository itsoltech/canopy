<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import { formatCount, formatDateTime, isoDateTime } from "#lib/shared/format.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";

  let {
    review,
    settings,
    draft = $bindable(),
    disabled,
    class: className,
  }: {
    review: ui.MemoryNoteReview;
    settings: ui.MemoryReflectionSettings;
    draft: ui.MemoryReflectionSettings;
    disabled: boolean;
    class?: ClassValue;
  } = $props();

  const title = "Review all memory notes";

  const states = new Map([
    ["running", "Reviewing notes…"],
    ["unavailable", "Note review unavailable"],
    ["completed", "Note review complete"],
    ["empty", "No notes to review"],
  ]);

  function toggleNotes(reviewNotes: boolean) {
    draft = { ...draft, reviewNotes, reviewThreadHistory: draft.reviewThreadHistory && reviewNotes };
  }
</script>

<div class={["settings-row grid min-w-0 grid-cols-1 gap-2 px-4 py-3.5", className]}>
  <SettingsRow
    flush
    {title}
    description="Canopy sends note contents from all projects, workers, bots and conversations to the selected model in batches."
  >
    {#snippet control()}
      <Switch name="review-notes" label={title} checked={!!draft.reviewNotes} {disabled} onchange={toggleNotes} />
    {/snippet}
    <p class="text-sm/5 text-pretty text-muted">
      Each review can use several model calls. You approve each edit or deletion.
    </p>
  </SettingsRow>
  {#if draft.reviewNotes}
    <div class="grid min-w-0 gap-1 text-sm/5 text-pretty text-muted">
      <p>
        The model compares notes within each scope for conflicts, repetition and outdated details. It doesn't check
        external sources.
      </p>
      {#if !settings.reviewNotes}
        <p class="font-medium text-ink">The first review usually starts within 30 seconds after you save.</p>
      {/if}
    </div>
    {#if settings.reviewThreadHistory !== undefined}
      <Checkbox
        name="review-thread-history"
        label="Use related thread history"
        description="For all project and worker notes, the model can read excerpts from your messages and final agent and subagent replies in linked threads, including archives."
        {disabled}
        bind:checked={
          () => !!draft.reviewThreadHistory, (reviewThreadHistory) => (draft = { ...draft, reviewThreadHistory })
        }
      />
    {/if}
  {/if}
  {#if settings.reviewThreadHistory && !draft.reviewThreadHistory}
    <p role="status" class="text-sm/5 text-pretty">
      {#if !draft.reviewNotes}Turning off note reviews also turns off related thread history.{/if}
      Saving removes pending suggestions based on thread history.
    </p>
  {/if}
  {#if settings.reviewNotes}
    <div role="status" class="grid min-w-0 gap-1 text-sm/5 text-pretty text-muted tabular-nums">
      <div class="flex flex-wrap gap-x-4 gap-y-1">
        <span class="font-medium text-ink">{states.get(review.state) ?? "Waiting to review notes"}</span>
        {#if review.total}
          <span>Model reviewed {formatCount(review.checked)} of {formatCount(review.total)}</span>
          <span>Skipped {formatCount(review.skipped)}</span>
          <span>Failed {formatCount(review.failed)}</span>
        {/if}
      </div>
      {#if review.skipped}
        <p>
          Canopy skips notes it flags as sensitive, notes that change during review and notes from disabled modules.
        </p>
      {/if}
      {#if review.state === "unavailable"}
        <p>Connect a worker that supports the selected model or choose another model.</p>
      {:else if review.failed}
        <p>
          A batch can fail if notes change or the model returns an unusable result. Canopy tries again at the next
          review.
        </p>
      {/if}
      {#if review.lastRunAt || review.nextRunAt}
        <div class="flex flex-wrap gap-x-4 gap-y-1">
          {#if review.lastRunAt}
            <time datetime={isoDateTime(review.lastRunAt)}>
              {review.state === "running" || review.state === "unavailable" ? "Started" : "Last review"}
              {formatDateTime(review.lastRunAt)}
            </time>
          {/if}
          {#if review.nextRunAt}
            <time datetime={isoDateTime(review.nextRunAt)}>
              {review.state === "unavailable" ? "Next attempt" : "Next review"}
              {formatDateTime(review.nextRunAt)}
            </time>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</div>
