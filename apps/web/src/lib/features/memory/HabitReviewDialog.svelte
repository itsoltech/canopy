<script lang="ts">
  import { tick, untrack } from "svelte";
  import { noteScopeLabel } from "@canopy/domain/memory-scopes";
  import { openProjectMessage } from "#lib/features/threads/project-message-jump.svelte.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import MemoryNoteContent from "./MemoryNoteContent.svelte";
  import ReviewThreadEvidence from "./ReviewThreadEvidence.svelte";
  import { noteReviewDrafts, suggestionKey, type MemorySuggestion } from "./habit-suggestions.svelte.ts";
  import type { SuggestionDecision } from "./habits-api.ts";
  import { habitExamples } from "./habits-format.ts";

  let {
    suggestion,
    open = $bindable(),
    onresolve,
    onreload,
    onexited,
  }: {
    suggestion: MemorySuggestion;
    open: boolean;
    onresolve: (decision: SuggestionDecision, text: string) => Promise<void>;
    onreload: () => void;
    onexited: () => void;
  } = $props();

  const habit = $derived("rule" in suggestion ? suggestion : undefined);
  const change = $derived("note" in suggestion ? suggestion : undefined);
  const deleting = $derived(change?.action === "delete");
  const key = $derived(suggestionKey(suggestion));

  let text = $state(
    untrack(() => ("rule" in suggestion ? suggestion.rule : (noteReviewDrafts.get(key) ?? suggestion.proposedBody))),
  );

  const maxLength = $derived(change ? 4000 : 240);
  const validText = $derived(!!text.trim() && text.length <= maxLength);
  let confirmation = $state<"delete" | "reject">();
  let pending = $state<SuggestionDecision>();
  const busy = $derived(!!pending);
  let failure = $state<{ stale: boolean; title: string; detail: string }>();
  const id = $props.id();

  const sources = $derived([
    ...new Map(habit?.evidence.filter((item) => item.threadId).map((item) => [item.threadId, item])).values(),
  ]);

  const reviewTitle = $derived(
    change?.actionLabel ?? (habit?.suspended ? "Review suspended habit" : "Review suggestion"),
  );

  const approveLabel = $derived(change ? "Apply changes" : habit?.suspended ? "Resume habit" : "Approve");

  const approveError = $derived(
    change
      ? "Could not update the note"
      : habit?.suspended
        ? "Could not resume the habit"
        : "Could not approve the suggestion",
  );

  async function confirmAction(next?: "delete" | "reject") {
    const target = next ? "cancel" : confirmation;
    confirmation = next;
    failure = undefined;
    await tick();
    document.getElementById(`${id}-${target}`)?.focus();
  }

  function openSource() {
    if (busy || !change?.threadEvidence) return;
    const { threadId, turnId, itemId } = change.threadEvidence;

    if (text !== change.proposedBody) noteReviewDrafts.set(key, text);
    else noteReviewDrafts.delete(key);

    open = false;
    void openProjectMessage({ threadId, sourceThreadId: threadId, turnId, itemId });
  }

  async function resolve(decision: SuggestionDecision) {
    if (busy || failure?.stale) return;

    if (decision === "approve" && (deleting || !validText)) return;

    if (decision === "delete" && (!deleting || confirmation !== "delete")) return;
    pending = decision;
    failure = undefined;

    try {
      await onresolve(decision, text);
      noteReviewDrafts.delete(key);
    } catch (cause) {
      failure = {
        stale: cause instanceof HttpError && [404, 409].includes(cause.status),
        title:
          decision === "reject"
            ? "Could not reject the suggestion"
            : decision === "delete"
              ? "Could not delete the note"
              : approveError,
        detail: cause instanceof Error ? cause.message : "",
      };
    } finally {
      pending = undefined;
    }
  }

  function close() {
    noteReviewDrafts.delete(key);
    open = false;

    if (failure?.stale) onreload();
  }
</script>

<Dialog
  bind:open={() => open, close}
  {onexited}
  dismissible={!busy}
  title={confirmation === "delete" ? "Delete note?" : confirmation === "reject" ? "Reject suggestion?" : reviewTitle}
  description={habit?.projectName ?? (change && confirmation === "delete" ? noteScopeLabel(change.note) : "")}
  size={change ? "lg" : "md"}
  stickyHeader={!!change}
>
  <div class="grid min-w-0 grid-cols-1 gap-4">
    {#if confirmation === "reject"}
      <p class="text-base/6 sm:text-sm/6">
        Canopy removes this suggestion and skips the same examples in future checks.
      </p>
    {:else if change}
      {#if confirmation === "delete"}
        <p class="text-base/6 wrap-anywhere sm:text-sm/6">
          This permanently deletes “{change.note.title}”. Other notes stay in memory.
        </p>
      {:else}
        <div class="grid gap-1">
          <h3 class="font-medium">Model’s reason</h3>
          <p class="text-base/6 wrap-anywhere whitespace-pre-wrap select-text sm:text-sm/6">{change.reason}</p>
        </div>
        {#if change.threadEvidence}
          <ReviewThreadEvidence
            evidence={change.threadEvidence}
            class="border-t border-divider pt-3"
            disabled={busy}
            onopen={openSource}
          />
        {/if}
        <MemoryNoteContent note={change.note} heading="Current note" class="gap-1.5 border-t border-divider pt-3" />
        {#if !deleting}
          <Field label="Proposed text" error={!text.trim() ? "Enter the note text." : undefined}>
            <Textarea name="body" bind:value={text} maxlength={maxLength} required rows={6} disabled={busy} />
          </Field>
        {/if}
        {#if change.evidence}
          <MemoryNoteContent
            note={change.evidence}
            heading="Related note"
            class="gap-1.5 border-t border-divider pt-3"
          />
        {/if}
      {/if}
    {:else if habit}
      <Field label="Rule">
        <Textarea name="habit-rule" bind:value={text} maxlength={maxLength} rows={3} disabled={busy} />
      </Field>
      <div class="grid min-w-0 gap-1 text-base/6 sm:text-sm/6">
        <h3 class="font-medium">{habitExamples(habit.evidenceCount)}</h3>
        {#if sources.length}
          <ul role="list" class="grid min-w-0 gap-1 text-muted">
            {#each sources as source (source.threadId)}
              <li class="min-w-0">
                <a
                  href={`/threads/${encodeURIComponent(source.threadId)}`}
                  class="rounded-sm wrap-anywhere underline underline-offset-2 focus-ring"
                >
                  {source.title || "Untitled thread"}
                </a>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  </div>
  {#snippet footer()}
    {#if failure?.stale}
      <Alert class="mb-3" tone="warning" title={change ? "This note or suggestion changed" : "This suggestion changed"}>
        {deleting
          ? "Reload the suggestions to see the latest notes."
          : "Copy any edits you want to keep before reloading suggestions."}
      </Alert>
    {:else if failure}
      <Alert class="mb-3" tone="error" title={failure.title}>
        {failure.detail ? "Check the details and try again." : "Check your connection and try again."}
        {#if failure.detail}
          <Disclosure class="mt-2">
            {#snippet summary()}Show details{/snippet}
            <div class="mt-1 flex min-w-0 items-start gap-2">
              <p class="max-h-28 min-w-0 flex-1 overflow-y-auto wrap-anywhere select-text">{failure.detail}</p>
              <CopyButton text={failure.detail} label="Copy error details" />
            </div>
          </Disclosure>
        {/if}
      </Alert>
    {/if}
    <DialogActions>
      {#if failure?.stale}
        <Button variant="primary" onclick={close}>Reload suggestions</Button>
      {:else if confirmation}
        <Button id={`${id}-cancel`} disabled={busy} onclick={() => confirmAction()}>Cancel</Button>
        {#if confirmation === "delete"}
          <Button variant="danger" icon="trash" loading={busy} onclick={() => resolve("delete")}>Delete note</Button>
        {:else}
          <Button variant="danger" loading={busy} onclick={() => resolve("reject")}>Reject suggestion</Button>
        {/if}
      {:else}
        <Button
          id={`${id}-reject`}
          disabled={busy}
          loading={pending === "reject"}
          onclick={() => (change ? resolve("reject") : confirmAction("reject"))}>Reject</Button
        >
        {#if deleting}
          <Button id={`${id}-delete`} variant="danger" disabled={busy} onclick={() => confirmAction("delete")}
            >Delete note</Button
          >
        {:else}
          <Button
            variant="primary"
            loading={pending === "approve"}
            disabled={busy || !validText}
            onclick={() => resolve("approve")}>{approveLabel}</Button
          >
        {/if}
      {/if}
    </DialogActions>
  {/snippet}
</Dialog>
