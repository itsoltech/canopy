<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import CodeTokens from "#lib/shared/ui/code/CodeTokens.svelte";
  import type { CodeToken } from "#lib/shared/ui/code/incremental.ts";
  import { ThreadDiffLineKind as Kind, type ThreadDiffFile, type ThreadDiffLine } from "./diff-api.ts";
  import { diffFileStatus } from "./diff-layout.ts";
  import type { DiffLineRange } from "./diff-comment.ts";

  let {
    file,
    offset,
    line,
    tokens,
    selectedSide,
    onselect,
    class: className,
  }: {
    file: ThreadDiffFile;
    offset: number;
    line?: ThreadDiffLine;
    tokens?: readonly CodeToken[];
    selectedSide?: DiffLineRange["side"];
    onselect: (side: DiffLineRange["side"], line: number, extend: boolean) => void;
    class?: ClassValue;
  } = $props();

  const commentable = $derived(
    line && (line.kind === Kind.CONTEXT || line.kind === Kind.ADDITION || line.kind === Kind.DELETION),
  );

  const sides = ["old", "new"] as const;

  const change = $derived(
    line?.kind === Kind.ADDITION ? "added" : line?.kind === Kind.DELETION ? "removed" : undefined,
  );
</script>

{#if offset === -1}
  <div
    class={[
      "flex h-full w-full min-w-0 items-center gap-3 border-y border-divider bg-surface px-3 font-sans text-base sm:text-sm",
      className,
    ]}
  >
    <span class="shrink-0 text-sm text-muted sm:text-xs">{diffFileStatus(file.status)}</span>
    <span class="min-w-0 truncate font-medium" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
      >{file.oldPath ? `${file.oldPath} → ` : ""}{file.path}</span
    >
    {#if file.binary}
      <span class="shrink-0 text-sm text-muted sm:text-xs">Binary</span>
    {:else}
      <span
        class="shrink-0 font-mono text-sm tabular-nums sm:text-xs"
        aria-label={`${file.additions} additions, ${file.deletions} deletions`}
      >
        <span class="text-emerald-700 dark:text-emerald-300">+{file.additions.toLocaleString()}</span>
        <span class="text-rose-700 dark:text-rose-300">−{file.deletions.toLocaleString()}</span>
      </span>
    {/if}
  </div>
{:else if !file.lineCount}
  <p class={["px-3 font-sans text-sm text-muted", className]}>
    {file.binary ? "Binary file changed" : "File metadata changed"}
  </p>
{:else if !line}
  <div class={["flex h-full items-center px-3 font-sans text-sm text-muted", className]} aria-hidden="true">
    Loading lines…
  </div>
{:else}
  <div
    data-change={change}
    class={[
      "flex h-full min-w-full items-center whitespace-pre",
      className,
      line.kind === Kind.HUNK && "bg-sky-500/8 text-sky-800 dark:bg-sky-400/8 dark:text-sky-300",
      line.kind === Kind.META && "text-muted",
    ]}
  >
    <span
      class="gutter sticky left-0 z-1 flex h-full shrink-0 items-center bg-surface text-sm text-muted tabular-nums select-none"
    >
      {#each sides as side}
        {@const number = side === "old" ? line.oldLine : line.newLine}
        {#if number && commentable}
          <button
            type="button"
            class="h-full w-14 shrink-0 px-1 text-right focus-ring hover:bg-zinc-950/6 focus-visible:-outline-offset-2 aria-pressed:bg-sky-500/25 aria-pressed:text-ink dark:hover:bg-white/10"
            aria-label={`Select ${side === "old" ? "original" : "changed"} line ${number} in ${file.path}`}
            aria-pressed={side === selectedSide}
            onclick={(event) => onselect(side, number, event.shiftKey)}>{number}</button
          >
        {:else}<span class="w-14 shrink-0 px-1 text-right">{number ?? ""}</span>{/if}
      {/each}
      <span aria-hidden="true" class="sign w-6 text-center font-semibold"
        >{change === "added" ? "+" : change === "removed" ? "−" : ""}</span
      >
      {#if change}<span class="sr-only">{change === "added" ? "Added line" : "Removed line"}</span>{/if}
    </span>
    <span class="source pr-4 selection:bg-sky-500/25"
      >{#if tokens}<CodeTokens {tokens} />{:else}{line.text}{/if}</span
    >
  </div>
{/if}

<style>
  .source {
    --code-comment: light-dark(var(--color-zinc-600), var(--color-zinc-300));
    --code-punctuation: light-dark(var(--color-zinc-600), var(--color-zinc-400));
    --code-string: light-dark(var(--color-emerald-800), var(--color-emerald-300));
    --code-regexp: light-dark(var(--color-teal-800), var(--color-teal-300));
    --code-constant: light-dark(var(--color-amber-800), var(--color-amber-300));
    --code-type: light-dark(var(--color-orange-800), var(--color-orange-300));
  }
  [data-change="added"] {
    --diff-tint: var(--color-emerald-500);
    --diff-sign: light-dark(var(--color-emerald-800), var(--color-emerald-300));
  }
  [data-change="removed"] {
    --diff-tint: var(--color-rose-500);
    --diff-sign: light-dark(var(--color-rose-800), var(--color-rose-300));
  }
  :global(:root[data-diff-colors="blue-orange"]) [data-change="added"] {
    --diff-tint: var(--color-sky-500);
    --diff-sign: light-dark(var(--color-sky-800), var(--color-sky-300));
  }
  :global(:root[data-diff-colors="blue-orange"]) [data-change="removed"] {
    --diff-tint: var(--color-orange-500);
    --diff-sign: light-dark(var(--color-orange-800), var(--color-orange-300));
  }
  [data-change] {
    background-color: color-mix(in oklab, var(--diff-tint) 22%, var(--color-surface));
  }
  [data-change] .gutter {
    background-color: inherit;
    color: var(--code-fg);
  }
  [data-change] .sign {
    color: var(--diff-sign);
  }
</style>
