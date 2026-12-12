<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { ui } from "@canopy/contracts";
  import { projectHref } from "#lib/features/projects/project-list.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { openProjectMessage } from "#lib/features/threads/project-message-jump.svelte.ts";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import EvidenceStatus from "./EvidenceStatus.svelte";
  import type { ReleaseBoard } from "./board.svelte.ts";

  let {
    board,
    plan,
    condition,
    class: className,
  }: {
    board: ReleaseBoard;
    plan: ui.ReleasePlan;
    condition: ui.ReleaseCondition;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const project = $derived(overview.project(condition.projectId));
  const thread = $derived("/threads/" + encodeURIComponent(condition.threadId));
  const blocked = $derived(Boolean(condition.blocker || condition.threadBlocker));
  let pinning = $state(false);

  async function choose(result: ui.ReleaseResult) {
    if (!result.ref) return;
    pinning = true;
    await board.change({ case: "setEvidence", value: { conditionId: condition.id, result: result.ref } }, plan);
    pinning = false;
  }

  function showAnswer(event: MouseEvent, ref: ui.ReleaseResultRef) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const { threadId } = condition;
    void openProjectMessage({ threadId, sourceThreadId: threadId, turnId: ref.turnId, itemId: ref.itemId });
  }
</script>

{#snippet answer(result: ui.ReleaseResult, candidate: boolean)}
  {#if result.ref}
    {@const ref = result.ref}
    <div class="grid min-w-0 grid-cols-1 gap-1 border-l-2 border-zinc-200 pl-3 dark:border-zinc-700">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-500 sm:text-xs">
        <TextLink href={thread} onclick={(event) => showAnswer(event, ref)}
          >{candidate ? "Latest answer" : "Selected answer"}</TextLink
        >
        {#if result.completedAt}
          <time datetime={result.completedAt}>{formatLocalDateTime(new Date(result.completedAt))}</time>
        {/if}
      </div>
      {#if result.preview}<p class="text-pretty wrap-anywhere text-zinc-700 select-text dark:text-zinc-300">
          {result.preview}
        </p>{/if}
    </div>
    {#if candidate}
      <div>
        <Button size="sm" disabled={board.saving} onclick={() => void choose(result)}>
          {condition.state === ui.ReleaseEvidenceState.MISSING ? "Use as evidence" : "Replace evidence"}
        </Button>
      </div>
    {/if}
  {/if}
{/snippet}

<article class={["grid min-w-0 grid-cols-1 gap-3 p-4 text-base/6 sm:text-sm/5", className]}>
  <div class="flex min-w-0 items-start gap-2">
    <div class="grid min-w-0 flex-1 grid-cols-1 gap-1">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {#if condition.threadId}
          <a
            class="flex min-w-0 items-center gap-2 font-medium focus-ring hover:underline"
            href={projectHref(condition.projectId)}
          >
            <ProjectMark name={condition.projectName} color={project?.color} imageBase64={project?.imageBase64} />
            <span class="wrap-anywhere">{condition.projectName}</span>
          </a>
        {/if}
        {#if blocked}<Badge tone="rose">Blocked</Badge>{/if}
        {#if !blocked || condition.state !== ui.ReleaseEvidenceState.CURRENT}
          <EvidenceStatus state={condition.state} pending={pinning} />
        {/if}
      </div>
      <h3 class="font-medium wrap-anywhere text-zinc-950 select-text dark:text-white">{condition.requirement}</h3>
      {#if condition.threadId}
        <p class="wrap-anywhere text-zinc-600 dark:text-zinc-400">
          <a
            href={thread}
            class="underline decoration-zinc-400/50 underline-offset-2 focus-ring hover:decoration-current"
            >{condition.threadTitle || "Untitled thread"}</a
          >
        </p>
      {:else}
        <p class="text-zinc-600 dark:text-zinc-400">
          This thread is unavailable. Edit the condition to choose another thread.
        </p>
      {/if}
    </div>
    {#if !plan.confirmed}
      <DropdownMenu label="Condition actions" placement="bottom-end" sheet>
        {#snippet trigger(props)}<IconButton
            {...props}
            icon="ellipsis-horizontal"
            label="Condition actions"
            aria-description={condition.requirement}
            disabled={board.saving}
          />{/snippet}
        <MenuItem icon="pencil-square" onselect={() => board.open({ kind: "edit", plan, condition })}
          >Edit condition</MenuItem
        >
        {#if condition.evidence}
          <MenuItem
            icon="x-mark"
            onselect={() => void board.change({ case: "setEvidence", value: { conditionId: condition.id } }, plan)}
            >Clear evidence</MenuItem
          >
        {/if}
        <MenuItem icon="trash" danger onselect={() => board.open({ kind: "remove", plan, condition })}
          >Remove condition</MenuItem
        >
      </DropdownMenu>
    {/if}
  </div>
  {#if blocked}
    <div class="grid grid-cols-1 gap-1 wrap-anywhere text-rose-800 dark:text-rose-300">
      {#if condition.threadBlocker}<p>{condition.threadBlocker}</p>{/if}
      {#if condition.blocker}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="min-w-0 whitespace-pre-wrap select-text">{condition.blocker}</p>
          <Button size="sm" disabled={board.saving} onclick={() => board.open({ kind: "edit", plan, condition })}
            >Edit blocker</Button
          >
        </div>
      {/if}
    </div>
  {/if}
  {#if condition.evidence}{@render answer(condition.evidence, false)}{/if}
  {#if condition.candidate}{@render answer(condition.candidate, true)}
  {:else if condition.threadId && !condition.threadBlocker && condition.state !== ui.ReleaseEvidenceState.CURRENT}
    <p class="text-zinc-600 dark:text-zinc-400">No current answer. Open the thread to request a result.</p>
  {/if}
</article>
