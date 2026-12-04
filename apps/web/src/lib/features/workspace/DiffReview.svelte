<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { fileName } from "@canopy/domain/file-references";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";
  import DiffReviewComment from "./DiffReviewComment.svelte";
  import { diffLineLabel } from "./diff-comment.ts";
  import type { DiffComment } from "./diff-drafts.svelte.ts";
  import type { DiffState } from "./diff-state.svelte.ts";

  let {
    state: diff,
    disabled = false,
    class: className,
  }: { state: DiffState; disabled?: boolean; class?: ClassValue } = $props();

  const review = $derived(diff.review);
  const comments = $derived(review.draft.comments);
  const stale = $derived(comments.some((comment) => comment.snapshotId !== diff.snapshotId));
  const empty = $derived((review.draft.pending?.comments ?? comments).find((comment) => !comment.text.trim()));

  const hasText = $derived(Boolean(review.draft.summary.trim() || comments.some((comment) => comment.text.trim())));

  let selectedId = $state("");
  let summaryOpen = $state(false);
  let confirmingDiscard = $state(false);
  const id = $props.id();
  const selectedIndex = $derived(comments.findIndex((comment) => comment.id === selectedId));
  const activeIndex = $derived(selectedIndex < 0 ? comments.length - 1 : selectedIndex);
  const active = $derived(comments[activeIndex]);

  const options = $derived(
    comments.map((comment) => ({
      value: comment.id,
      label: fileName(comment.path),
      suffix: diffLineLabel(comment),
      tooltip: comment.path,
      description: comment.text.trim().split("\n", 1)[0]?.slice(0, 120) || "Comment is empty",
    })),
  );

  $effect(() => {
    if (review.open) {
      selectedId = "";
      summaryOpen = untrack(() => Boolean(review.draft.summary));
    } else {
      confirmingDiscard = false;
    }
  });

  async function toggleSummary() {
    summaryOpen = !summaryOpen;

    if (summaryOpen && !review.draft.pending) {
      await tick();
      document.getElementById(`${id}-summary`)?.focus();
    }
  }

  async function remove(comment: DiffComment) {
    const next = comments[activeIndex + 1] ?? comments[activeIndex - 1];
    review.remove(comment.id);
    selectedId = next?.id ?? "";
    await tick();
    document.getElementById(next ? `${id}-${next.id}` : `${id}-summary-toggle`)?.focus({ preventScroll: true });
  }

  function discard() {
    if (hasText) confirmingDiscard = true;
    else review.discard();
  }
</script>

<Dialog
  bind:open={review.open}
  title="Review changes"
  size="output"
  fullscreen
  stickyHeader
  class={className}
  description="Sends one message to this thread."
>
  <div class="space-y-4">
    {#if stale}
      <Alert tone="warning">Some comments quote earlier changes. Check the code before sending.</Alert>
    {/if}
    {#if review.error}
      <Alert tone="error">{review.error}</Alert>
    {:else if review.draft.pending && !review.sending}
      <Alert tone="warning">Sending wasn’t confirmed. Retry the saved review.</Alert>
    {/if}
    {#if review.notice}<Alert tone="warning">{review.notice}</Alert>{/if}
    {#if disabled}<Alert tone="warning">This thread cannot receive messages. Reopen it or choose another thread.</Alert
      >{/if}
    {#if active}
      {#if comments.length > 1}
        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <label for={`${id}-comments`} class="text-base font-medium tabular-nums sm:text-sm">
            Comment {(activeIndex + 1).toLocaleString()} of {comments.length.toLocaleString()}
          </label>
          <Select
            id={`${id}-comments`}
            value={active.id}
            {options}
            class="w-full sm:w-88"
            onchange={(value) => (selectedId = value)}
          />
        </div>
      {/if}
      {@const comment = active}
      {#key comment.id}
        <DiffReviewComment
          {comment}
          inputId={`${id}-${comment.id}`}
          stale={comment.snapshotId !== diff.snapshotId}
          locked={review.locked(comment.id)}
          onedit={(text) => review.edit(comment.id, text)}
          onremove={() => remove(comment)}
        />
      {/key}
      {#if empty && !review.draft.pending && empty.id !== comment.id}
        <Alert tone="warning">
          A comment is empty.
          {#snippet actions()}
            <Button size="sm" onclick={() => (selectedId = empty?.id ?? "")}>Show empty comment</Button>
          {/snippet}
        </Alert>
      {/if}
    {:else}
      <div class="space-y-1 rounded-xl border border-divider bg-panel px-4 py-5">
        <h3 class="text-base font-medium sm:text-sm">No comments yet</h3>
        <p class="text-base text-muted sm:text-sm">Select a line number in the diff to add a comment.</p>
      </div>
    {/if}
    <div>
      <Button
        id={`${id}-summary-toggle`}
        variant="ghost"
        size="sm"
        aria-expanded={summaryOpen}
        aria-controls={`${id}-summary-panel`}
        onclick={toggleSummary}
      >
        <span class="summary-mark" class:expanded={summaryOpen} aria-hidden="true"></span>
        {summaryOpen ? "Hide summary" : review.draft.summary ? "Show summary" : "Add summary"}
      </Button>
      <div id={`${id}-summary-panel`} inert={!summaryOpen}>
        {#if summaryOpen}
          <div class="space-y-1.5 pt-2" transition:expand={{ instantReduced: true }}>
            <label for={`${id}-summary`} class="text-base font-medium sm:text-sm">Review summary</label>
            <Textarea
              id={`${id}-summary`}
              name="review-summary"
              rows={2}
              maxlength={4000}
              disabled={Boolean(review.draft.pending)}
              value={review.draft.summary}
              oninput={(event) => review.save(event.currentTarget.value)}
            />
          </div>
        {/if}
      </div>
    </div>
  </div>
  {#snippet footer()}
    <div class="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap sm:justify-end">
      <div class="justify-self-start sm:mr-auto">
        <Button variant="ghost" disabled={review.sending || Boolean(review.draft.pending)} onclick={discard}
          >Discard review</Button
        >
      </div>
      <Button variant="ghost" class="justify-self-end" onclick={() => (review.open = false)}>Keep draft</Button>
      <Button
        variant="primary"
        class="col-span-2 w-full sm:w-auto"
        loading={review.sending}
        disabled={disabled || (!comments.length && !review.draft.summary.trim()) || Boolean(empty)}
        onclick={() => review.send()}>{review.draft.pending ? "Retry review" : "Send review"}</Button
      >
    </div>
  {/snippet}
</Dialog>

<Dialog bind:open={confirmingDiscard} title="Discard review">
  <p class="text-base sm:text-sm">This deletes the saved summary and comments.</p>
  {#snippet footer()}
    <div class="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" data-autofocus onclick={() => (confirmingDiscard = false)}>Cancel</Button>
      <Button
        variant="danger"
        onclick={() => {
          confirmingDiscard = false;
          review.discard();
        }}>Discard review</Button
      >
    </div>
  {/snippet}
</Dialog>

<style>
  .summary-mark {
    position: relative;
    inline-size: 0.875rem;
    block-size: 0.875rem;
  }

  .summary-mark::before,
  .summary-mark::after {
    position: absolute;
    inset: 0;
    margin: auto;
    border-radius: 9999px;
    background: currentColor;
    content: "";
  }

  .summary-mark::before {
    inline-size: 0.625rem;
    block-size: 0.09375rem;
  }

  .summary-mark::after {
    inline-size: 0.09375rem;
    block-size: 0.625rem;
  }

  .summary-mark.expanded::after {
    transform: scaleY(0);
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(html[data-motion="full"]) .summary-mark::after {
      transition: transform var(--duration-quick) var(--ease-smooth-out);
    }
  }
</style>
