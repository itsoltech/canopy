<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { Workspace } from "@canopy/domain/workspace";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import DiffCommentDialog from "./DiffCommentDialog.svelte";
  import DiffRow from "./DiffRow.svelte";
  import DiffReview from "./DiffReview.svelte";
  import { getDiffState } from "./diff-state.svelte.ts";
  import { DIFF_PAGE_LINES, diffPageTargets } from "./diff-pages.svelte.ts";
  import { DiffLayout } from "./diff-layout.ts";
  import { diffLineLabel, selectionSpan } from "./diff-comment.ts";
  import { DiffSelection } from "./diff-selection.svelte.ts";
  import { ThreadDiffError } from "./diff-api.ts";

  let {
    view,
    disabled = false,
    class: className,
  }: { view: Workspace; disabled?: boolean; class?: ClassValue } = $props();

  const diff = $derived(getDiffState(view));
  const invalidSnapshot = $derived(diff.snapshotId ? diff.pages.invalidSnapshot : undefined);
  const selection = new DiffSelection();
  const range = $derived(selection.range);
  const span = $derived(range && selectionSpan(range));
  const layout = $derived(new DiffLayout(diff.files));
  let scroller = $state<HTMLDivElement>();
  let height = $state(500);
  let width = $state(500);
  let horizontalLeft = $state(0);
  let rowHeight = $state(20);
  let top = $state(0);
  let physicalTop = $state(0);
  let direction = $state(1);
  let selecting = $state(false);
  const totalHeight = $derived(layout.rows * rowHeight + Math.max(0, height - rowHeight));
  const physicalHeight = $derived(Math.min(8_000_000, totalHeight));
  const ratio = $derived(Math.max(1, (totalHeight - height) / Math.max(1, physicalHeight - height)));
  const first = $derived(Math.max(0, Math.floor(top / rowHeight) - 8));
  const count = $derived(Math.ceil(height / rowHeight) + 16);
  const rows = $derived(layout.window(first, count));
  const file = $derived(diff.files[layout.fileAt(Math.floor(top / rowHeight))]);
  const path = $derived(invalidSnapshot ? diff.activePath : file?.path);
  const lineCount = $derived(diff.review.draft.comments.length);

  $effect(() => {
    const current = diff;
    void current.checkoutRevision;

    untrack(() => current.ensure());
  });

  $effect(() => {
    const current = diff;

    return () => current.pages.pause();
  });

  $effect(() => {
    void diff.snapshotId;

    return () => selection.reset();
  });

  $effect(() => {
    const current = diff;
    const snapshot = current.snapshotId;
    const ahead = Math.max(DIFF_PAGE_LINES, count * 3);
    const before = layout.window(Math.max(0, first - ahead), Math.min(first, ahead));
    const after = layout.window(first + count, ahead);

    const targets = diffPageTargets([
      ...rows,
      ...(direction > 0 ? after : before),
      ...(direction > 0 ? before : after),
    ]);

    if (snapshot) untrack(() => current.pages.window(snapshot, targets));
    else untrack(() => current.pages.pause());
  });

  $effect(() => {
    const pages = diff.pages;
    const targets = selecting ? [] : diffPageTargets(rows);
    void pages.revision;

    untrack(() => pages.highlight(targets, () => !trackSelection()));
  });

  $effect(() => {
    const element = scroller;
    const snapshot = diff.snapshotId;
    void layout;

    if (!element || !snapshot) return;
    untrack(() => {
      element.scrollTop = diff.scroll / ratio;
      physicalTop = element.scrollTop;
      top = physicalTop * ratio;
    });
  });

  $effect(() => {
    const target = diff.target;
    const element = scroller;
    const at = target && target.revision > diff.navigated ? layout.paths.get(target.path) : undefined;

    if (element && at !== undefined)
      untrack(() => {
        element.scrollTop = Math.ceil((at * rowHeight) / ratio);
        physicalTop = element.scrollTop;
        top = physicalTop * ratio;
        diff.scroll = top;

        if (target) diff.navigated = target.revision;
      });
  });

  $effect(() => {
    const path = file?.path;

    if (path) untrack(() => (diff.activePath = path));
  });

  function trackSelection(): boolean {
    const element = scroller;
    const selection = element?.ownerDocument.getSelection();
    selecting = !!(element && selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(element));

    return selecting;
  }

  function saveComment(text: string): string {
    const context = selection.context;

    if (!context || context.snapshotId !== diff.snapshotId) return "The diff changed. Select the lines again.";

    if (!diff.review.add(context, text)) return diff.review.notice;

    selection.commentOpen = false;
    selection.clear();

    return "";
  }
</script>

<svelte:document onselectionchange={trackSelection} />

<div class={["density-chrome relative flex h-full min-h-0 min-w-0 flex-col bg-surface", className]}>
  <span class="invisible absolute h-6 sm:h-5 pointer-coarse:h-10" bind:clientHeight={rowHeight}></span>
  <div class="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-divider px-3 py-1">
    <p class="min-w-0 flex-1 truncate text-base sm:text-sm" title={path}>{path || "Local changes"}</p>
    <Button size="sm" variant="ghost" onclick={() => (diff.review.open = true)}
      >Review{lineCount ? ` (${lineCount.toLocaleString()})` : ""}</Button
    >
    <IconButton
      icon="arrow-path"
      label="Refresh changes"
      size="sm"
      disabled={diff.loading}
      onclick={() => diff.refresh()}
    />
  </div>
  {#if !invalidSnapshot && range && span}
    <div
      role="group"
      aria-label="Comment selection"
      class="absolute right-5 bottom-4 left-5 z-4 ml-auto flex w-fit flex-wrap items-center justify-end gap-x-2 gap-y-1 rounded-lg border border-divider bg-surface px-2 py-1.5 shadow-lg dark:shadow-none"
    >
      <p class="mr-auto px-1 text-sm" role="status">
        {selection.extending
          ? "Select the last line on the same side."
          : diffLineLabel({
              side: range.side,
              line: span[0].line,
              endLine: span[0].line === span[1].line ? undefined : span[1].line,
            })}
      </p>
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={selection.extending}
        disabled={selection.reading}
        onclick={() => {
          selection.toggleRange();
          if (selection.extending)
            (scroller?.querySelector<HTMLButtonElement>("button[aria-pressed='true']") ?? scroller)?.focus({
              preventScroll: true,
            });
        }}>Select range</Button
      >
      <Button
        size="sm"
        variant="primary"
        loading={selection.reading}
        disabled={selection.extending}
        onclick={() => selection.compose(diff)}>Add comment</Button
      >
      <IconButton icon="x-mark" size="sm" label="Clear selection" onclick={() => selection.clear()} />
      {#if selection.error}<p role="alert" class="basis-full px-1 text-sm text-rose-700 dark:text-rose-300">
          {selection.error}
        </p>{/if}
    </div>
  {/if}
  {#if !invalidSnapshot && diff.error}<Alert tone="error" banner>{diff.error}</Alert>{/if}
  {#if !invalidSnapshot && diff.pages.error}
    <Alert tone="error" banner
      >{diff.pages.error}
      {#snippet actions()}<Button size="sm" onclick={() => diff.pages.retry()}>Retry lines</Button>{/snippet}
    </Alert>
  {/if}
  {#if invalidSnapshot}
    <div class="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 text-center">
      <div class="max-w-md space-y-3">
        <p class="text-base font-medium sm:text-sm" role="status">
          {invalidSnapshot === ThreadDiffError.SNAPSHOT_EXPIRED
            ? "Diff preview expired"
            : "The working directory changed"}
        </p>
        {#if diff.error}<Alert tone="error">{diff.error}</Alert>{/if}
        <Button loading={diff.loading} onclick={() => diff.refresh()}>Refresh changes</Button>
      </div>
    </div>
  {:else if !diff.files.length}
    <div class="flex min-h-0 flex-1 items-center justify-center p-6 text-center" role="status">
      <div class="max-w-md space-y-2">
        <p class="text-base font-medium sm:text-sm">
          {diff.loading
            ? "Loading changes…"
            : diff.loaded && !diff.error
              ? "No local changes"
              : "Changes are unavailable"}
        </p>
        {#if diff.loaded && !diff.error}<p class="text-base text-muted sm:text-sm">
            Staged, unstaged and untracked changes appear here.
          </p>{/if}
      </div>
    </div>
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      bind:this={scroller}
      bind:clientHeight={height}
      bind:clientWidth={width}
      tabindex="0"
      role="region"
      aria-label="Local Git diff"
      class="min-h-0 min-w-0 flex-1 scroll-stable overflow-auto overscroll-contain font-mono text-base focus-ring select-text focus-visible:-outline-offset-2 sm:text-sm"
      onscroll={() => {
        const previousTop = top;
        physicalTop = scroller?.scrollTop ?? 0;
        horizontalLeft = scroller?.scrollLeft ?? 0;
        top = physicalTop * ratio;
        if (top !== previousTop) direction = top > previousTop ? 1 : -1;
        diff.scroll = top;
      }}
    >
      <div class="relative min-w-full" style:height={`${physicalHeight}px`}>
        {#each rows as row (row.index)}
          {@const { line, tokens } = diff.pages.row(row.file.path, row.offset)}
          <div
            class={["absolute", row.offset === -1 ? "" : "min-w-full"]}
            style:left={`${row.offset === -1 ? horizontalLeft : 0}px`}
            style:width={row.offset === -1 ? `${width}px` : undefined}
            style:top={`${row.index * rowHeight - top + physicalTop}px`}
            style:height={`${rowHeight}px`}
          >
            <DiffRow
              file={row.file}
              offset={row.offset}
              {line}
              {tokens}
              selectedSide={range?.path === row.file.path &&
              span &&
              row.offset >= span[0].offset &&
              row.offset <= span[1].offset
                ? range.side
                : undefined}
              onselect={(side, line, extend) =>
                selection.pick(
                  { snapshotId: diff.snapshotId, path: row.file.path, side, first: { offset: row.offset, line } },
                  extend,
                )}
            />
          </div>
        {/each}
      </div>
    </div>
  {/if}
  <DiffCommentDialog
    bind:open={selection.commentOpen}
    context={selection.context}
    onsave={saveComment}
    onexited={() => (selection.context = undefined)}
  />
  <DiffReview state={diff} {disabled} />
</div>
