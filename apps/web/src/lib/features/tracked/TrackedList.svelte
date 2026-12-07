<script lang="ts" generics="Row">
  import "#lib/features/navigation/sidebar-rows.css";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import WindowedList from "#lib/shared/ui/WindowedList.svelte";
  import type { TrackedStatus } from "./tracked-feed.svelte.ts";

  /**
   * The rows of a tracked list in groups under their headings, kept short in the DOM (`WindowedList`, scrolled by the
   * nearest scrolling parent). Six placeholders stand in for the first page, an error offers Retry above the rows
   * already shown, and `Load more` reads the next page.
   */
  let {
    rows,
    key,
    group,
    groupKey,
    status,
    error = "",
    errorTitle,
    hasMore,
    loadingMore,
    onmore,
    onretry,
    row: renderRow,
    empty,
    class: className,
  }: {
    rows: readonly Row[];
    key: (row: Row) => string;
    /** The heading a row sits under; rows keep their order within it and groups follow their first row. */
    group?: ((row: Row) => string) | undefined;
    /** What keeps two groups apart when their headings read alike; the heading by default. */
    groupKey?: ((row: Row) => string) | undefined;
    status: TrackedStatus;
    error?: string;
    errorTitle: string;
    hasMore: boolean;
    loadingMore: boolean;
    onmore: () => void;
    onretry: () => void;
    row: Snippet<[Row]>;
    /** Shown once a page arrived with no rows. */
    empty: Snippet;
    class?: ClassValue;
  } = $props();

  type Entry = { kind: "heading"; key: string; label: string } | { kind: "row"; key: string; row: Row };

  const entries = $derived.by(() => {
    if (!group) return rows.map((value): Entry => ({ kind: "row", key: `row:${key(value)}`, row: value }));
    const groups = new Map<string, { label: string; members: Row[] }>();

    for (const value of rows) {
      const id = groupKey?.(value) ?? group(value);
      const known = groups.get(id);

      if (known) known.members.push(value);
      else groups.set(id, { label: group(value), members: [value] });
    }

    return [...groups].flatMap(([id, { label, members }]): Entry[] => [
      { kind: "heading", key: `group:${id}`, label },
      ...members.map((value): Entry => ({ kind: "row", key: `row:${key(value)}`, row: value })),
    ]);
  });
</script>

<div class={["grid min-w-0 gap-1", className]}>
  {#if status === "error"}
    <Alert tone="error" title={errorTitle}>
      {error || "Check the connection, then retry."}
      {#snippet actions()}<Button size="sm" onclick={onretry}>Retry</Button>{/snippet}
    </Alert>
  {/if}
  {#if (status === "loading" || status === "idle") && !rows.length}
    <div class="grid gap-1" role="status" aria-label="Loading">
      {#each { length: 6 }, index (index)}
        <div class="sidebar-row-padding flex items-start gap-2 py-1.5">
          <Skeleton class="mt-0.5 size-4 shrink-0 rounded-full" />
          <div class="grid flex-1 gap-1.5"><Skeleton class="h-3.5 w-4/5" /><Skeleton class="h-3 w-1/2" /></div>
        </div>
      {/each}
    </div>
  {:else if status === "ready" && !rows.length}
    {@render empty()}
  {:else if rows.length}
    <WindowedList
      items={entries}
      key={(entry) => entry.key}
      group={(entry) => entry.kind}
      estimate={(kind) => (kind === "heading" ? 32 : 64)}
    >
      {#snippet row(entry)}
        {#if entry.kind === "heading"}
          <h3
            class="sidebar-row-padding flex h-8 min-w-0 items-end pb-1 text-sm font-medium text-zinc-500 sm:text-xs dark:text-zinc-400"
            title={entry.label}
          >
            <span class="truncate">{entry.label}</span>
          </h3>
        {:else}{@render renderRow(entry.row)}{/if}
      {/snippet}
    </WindowedList>
  {/if}
  {#if hasMore && (rows.length || status === "ready")}
    <div class="sidebar-row-padding py-1">
      <Button variant="ghost" size="sm" loading={loadingMore} onclick={onmore}>Load more</Button>
    </div>
  {/if}
</div>
