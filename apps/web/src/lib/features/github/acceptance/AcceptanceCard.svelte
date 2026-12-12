<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { github } from "@canopy/contracts";
  import { onMount, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { readArtifacts } from "#lib/features/threads/artifacts/artifact-read.ts";
  import { formatDateTime } from "#lib/shared/format.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { syncAcceptance } from "../api.ts";
  import { invalidations } from "../invalidations.ts";
  import { choices, publications, returnPrompt } from "./evidence.ts";
  import AcceptanceHistory from "./AcceptanceHistory.svelte";
  import CriterionEditor from "./CriterionEditor.svelte";
  import CriterionRow from "./CriterionRow.svelte";
  import ReturnDialog from "./ReturnDialog.svelte";

  let {
    threadId,
    snapshot,
    pr,
    available,
    onrefresh,
    ondraft,
    class: className,
  }: {
    threadId: string;
    snapshot: github.PullRequestSnapshot;
    pr: github.PullRequestRef;
    available: boolean;
    onrefresh: () => void;
    ondraft: (prompt: string) => void;
    class?: ClassValue;
  } = $props();

  type Change = github.SyncPullRequestAcceptanceRequest["change"];

  const headSha = $derived(snapshot.summary?.headSha ?? "");
  const artifacts = $derived(readArtifacts(threadId));
  let review = $state.raw<github.PullRequestAcceptance>();
  const current = $derived(review?.current);
  const gaps = $derived(current?.criteria.filter((item) => item.state !== github.AcceptanceState.CONFIRMED) ?? []);
  let busy = $state(false);
  let error = $state("");
  let unlinked = $state(false);
  let dialog = $state.raw<{ kind: "edit"; item?: github.AcceptanceCriterion } | { kind: "return" }>();

  const needsArtifacts = $derived(
    dialog?.kind === "edit" || review?.history.some(hasArtifact) || (current && hasArtifact(current)),
  );

  const index = $derived(needsArtifacts ? artifacts.data : undefined);
  const sources = $derived(publications(index?.items ?? []));
  const options = $derived(choices(review?.checks ?? [], sources));

  function hasArtifact(version: github.AcceptanceRevision) {
    return version.criteria.some((item) => item.evidence.case === "artifact");
  }

  let disposed = false;
  let queued = false;
  let force = false;

  function reload() {
    if (!available) return;

    if (busy || dialog) queued = true;
    else void sync();
  }

  onMount(() => {
    const all = invalidations.subscribe(pr.id, () => {
      force = true;
      reload();
    });

    const checks = invalidations.subscribe(`${pr.id}:checks`, reload);

    return () => {
      disposed = true;
      all();
      checks();
    };
  });

  // A background refresh can briefly return a stale summary. Keep the editor mounted for the same
  // account and SHA. A write still needs a fresh server-side check of the PR and the open revision.
  $effect(() => {
    if (available) untrack(reload);
    else if (!untrack(() => dialog)) review = undefined;
  });

  $effect(() => {
    const data = index;

    if (data && untrack(() => current && hasArtifact(current))) untrack(reload);
  });

  function closeDialog() {
    dialog = undefined;

    if (!available) review = undefined;
    else if (queued || error) reload();
  }

  async function sync(change?: Change, beforeRevision = 0n) {
    if (busy || disposed) return false;
    busy = true;
    queued = false;
    const refresh = force;
    force = false;
    error = "";
    const expectedRevision = current?.revision ?? 0n;

    try {
      const result = await syncAcceptance(
        create(github.SyncPullRequestAcceptanceRequestSchema, {
          threadId,
          pullRequestId: pr.id,
          accountId: snapshot.accountId,
          accessRevision: snapshot.accessRevision,
          headSha,
          expectedRevision,
          refresh,
          beforeRevision,
          ...(change && { change }),
        }),
      );

      if (disposed || !result.current) return false;
      unlinked = false;

      if (beforeRevision && result.current.revision !== expectedRevision) {
        queued = true;

        return false;
      }

      if (review && result.current.revision === expectedRevision) {
        if (beforeRevision) result.history = [...review.history, ...result.history];
        else if (review.history.length > result.history.length) {
          result.history = review.history;
          result.nextBeforeRevision = review.nextBeforeRevision;
        }
      }

      review = result;

      if (change?.case === "returnForChanges") ondraft(returnPrompt(pr, result.current));

      return true;
    } catch (cause) {
      if (disposed) return false;

      if (cause instanceof HttpError && [403, 404].includes(cause.status)) {
        review = undefined;
        dialog = undefined;
        unlinked = cause.status === 404;
      }

      error =
        cause instanceof HttpError && [400, 409, 412].includes(cause.status)
          ? cause.message
          : dialog
            ? "Canopy couldn’t verify the evidence. Close this dialog and refresh the pull request."
            : "Canopy couldn’t verify the evidence.";

      return false;
    } finally {
      busy = false;

      if (queued && !dialog && !disposed) void sync();
    }
  }
</script>

{#if available && !unlinked}
  <section
    aria-label="Acceptance criteria"
    aria-busy={busy}
    class={["@container min-w-0 rounded-xl border border-divider bg-surface px-3 sm:px-4", className]}
  >
    <header class="flex flex-wrap items-center justify-between gap-2 py-3">
      <div class="min-w-0">
        <h3 class="text-base/5 font-semibold text-ink sm:text-sm/5">Acceptance criteria</h3>
        <p role="status" class="mt-0.5 text-sm/5 wrap-anywhere text-muted tabular-nums sm:text-xs/5">
          <code title={headSha} class="select-text">{headSha.slice(0, 8)}</code>
          {#if current && !error && current.criteria.length}
            · {current.criteria.length - gaps.length} of {current.criteria.length} confirmed
          {:else if !current && !error}
            · Checking evidence…{/if}
        </p>
      </div>
      {#if current && !error}
        {#if current.criteria.length < 32}
          <Button size="sm" disabled={busy} onclick={() => (dialog = { kind: "edit" })}>Add criterion</Button>
        {:else}<span class="text-sm text-muted sm:text-xs">Limit of 32 criteria</span>{/if}
      {/if}
    </header>
    {#if error && !dialog}
      <Alert class="mb-3"
        >{error}
        <Button size="sm" variant="ghost" disabled={busy} onclick={onrefresh}>Refresh pull request</Button></Alert
      >
    {:else if review && current}
      {@const decision = current.decision}
      {#if review.checksIncomplete && current.criteria.some((item) => item.evidence.case === "check" && item.state === github.AcceptanceState.MISSING)}
        <p role="status" class="pb-3 text-sm text-muted sm:text-xs">
          Some check results are missing. Refresh the pull request to try again.
        </p>
      {/if}
      {#if current.criteria.length}
        <ul class="divide-y divide-divider border-y border-divider">
          {#each current.criteria as item (item.id)}
            <CriterionRow
              {threadId}
              {item}
              {headSha}
              {sources}
              disabled={busy}
              onedit={() => (dialog = { kind: "edit", item })}
              returned={decision.case === "returned" && decision.value.criterionIds.includes(item.id)}
            />
          {/each}
        </ul>
        <div class="flex flex-wrap items-center justify-between gap-2 py-3">
          {#if decision.case}
            <p role="status" class="text-sm text-ink sm:text-xs">
              {decision.case === "accepted" ? "Accepted" : "Returned for changes"}
              {#if current.recordedAt}
                · {formatDateTime(current.recordedAt)}{/if}
            </p>
          {:else}
            <p class="text-sm text-muted sm:text-xs">
              {gaps.length ? "Confirm every criterion to accept." : "Acceptance stays in Canopy."}
            </p>
          {/if}
          {#if gaps.length}
            <Button size="sm" disabled={busy} onclick={() => (dialog = { kind: "return" })}>Return for changes</Button>
          {:else if decision.case !== "accepted"}
            <Button size="sm" variant="primary" disabled={busy} onclick={() => sync({ case: "accept", value: true })}
              >Accept work</Button
            >
          {/if}
        </div>
      {/if}
      {#if review.history.length}
        <AcceptanceHistory
          {threadId}
          history={review.history}
          {sources}
          more={!!review.nextBeforeRevision}
          {busy}
          onmore={() => void sync(undefined, review?.nextBeforeRevision)}
        />
      {/if}
    {/if}
  </section>
{/if}

{#if review}
  {#if dialog?.kind === "edit"}
    <CriterionEditor
      {threadId}
      item={dialog.item}
      {headSha}
      {options}
      {busy}
      {error}
      incomplete={review.checksIncomplete}
      artifactError={!!artifacts.snapshot.error}
      onsave={(value) => sync({ case: "save", value })}
      onremove={(value) => sync({ case: "removeId", value })}
      onclose={closeDialog}
    />
  {:else if dialog?.kind === "return"}
    <ReturnDialog
      {gaps}
      {busy}
      {error}
      onreturn={(criterionIds) =>
        sync({ case: "returnForChanges", value: create(github.AcceptanceReturnSchema, { criterionIds }) })}
      onclose={closeDialog}
    />
  {/if}
{/if}
