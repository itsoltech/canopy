<script lang="ts" module>
  /** Why a group's source is not read in full, for the icon button on its heading. */
  export interface GroupStatus {
    tone: "info" | "warning";
    /** The button's name (`itsoltech/canopy: listed in part. Show list status`). */
    label: string;
  }
</script>

<script lang="ts" generics="Row">
  import "#lib/features/navigation/sidebar-rows.css";
  import { tick, untrack, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Delayed from "#lib/shared/ui/Delayed.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MiddleTruncatedText from "#lib/shared/ui/MiddleTruncatedText.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import WindowedList from "#lib/shared/ui/WindowedList.svelte";
  import { holdRow, revealRow, rowNav } from "./row-nav.ts";
  import type { TrackedStatus } from "./tracked-feed.svelte.ts";

  /**
   * The rows of a tracked list in groups under their headings, kept short in the DOM (`WindowedList`, scrolled by the
   * nearest scrolling parent). It owns the list's one placeholder, shown only for a load that takes a moment. Rows
   * that wait for the answer to a filter change dim and stay clickable; the list says it is empty only once the
   * gateway answered. The heading of the group at the top stays pinned while its rows scroll, a heading whose source
   * was not read in full carries an icon button for the list's status, and arrow keys move between rows. An error
   * with nothing to show offers Retry, and `Load more` reads the next page.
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
    pending = false,
    loading = false,
    currentKey,
    headingLead,
    headingCut = "end",
    groupStatus,
    onstatus,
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
    /** The filters changed and the gateway has not answered: the rows are a guess. */
    pending?: boolean;
    /** The caller does not know yet whether it lists anything (the gateway's capabilities). */
    loading?: boolean;
    /** The open row's `key`: it scrolls into view once, when the rows first hold it. */
    currentKey?: string | undefined;
    /** A mark before a heading's text (the tracker of an account), given the group's first row. */
    headingLead?: Snippet<[Row]> | undefined;
    /** Where a long heading is cut: `middle` keeps both ends of `owner/repository`. */
    headingCut?: "end" | "middle";
    /** Why the source of a row's group is not read in full; none for a ready one. */
    groupStatus?: ((row: Row) => GroupStatus | undefined) | undefined;
    /** Opens the list's status panel, from a heading's icon button. */
    onstatus?: (() => void) | undefined;
    class?: ClassValue;
  } = $props();

  interface Heading {
    kind: "heading";
    key: string;
    label: string;
    first: Row;
  }

  type Entry = Heading | { kind: "row"; key: string; row: Row; heading: Heading | undefined };

  /** Estimated heights (px) until rows are measured. */
  const HEADING = 32;
  const ROW = 64;

  /** Rows dim only for an answer that takes this long (ms). */
  const DIM_AFTER_MS = 150;

  const entries = $derived.by(() => {
    const entry = (value: Row, heading?: Heading): Entry => ({
      kind: "row",
      key: `row:${key(value)}`,
      row: value,
      heading,
    });

    if (!group) return rows.map((value) => entry(value));
    const groups = new Map<string, { heading: Heading; members: Row[] }>();

    for (const value of rows) {
      const id = groupKey?.(value) ?? group(value);
      const known = groups.get(id);

      if (known) known.members.push(value);
      else {
        groups.set(id, {
          heading: { kind: "heading", key: `group:${id}`, label: group(value), first: value },
          members: [value],
        });
      }
    }

    return [...groups.values()].flatMap(({ heading, members }): Entry[] => [
      heading,
      ...members.map((value) => entry(value, heading)),
    ]);
  });

  let list = $state<HTMLDivElement>();
  let top = $state.raw<Entry>();
  let dim = $state(false);
  const pinned = $derived(top?.kind === "heading" ? top : top?.heading);
  const waiting = $derived(loading || pending || status === "loading" || status === "idle");

  $effect(() => {
    if (!pending || !rows.length) {
      dim = false;

      return;
    }

    const timer = setTimeout(() => (dim = true), DIM_AFTER_MS);

    return () => clearTimeout(timer);
  });

  $effect.pre(() => {
    if (!list || pending) return;
    const offsets = new Map<string, number>();
    let above = 0;

    for (const entry of entries) {
      offsets.set(entry.key, above);
      above += entry.kind === "heading" ? HEADING : ROW;
    }

    const restore = holdRow(list, offsets);

    if (restore) void tick().then(restore);
  });

  let revealed: string | undefined;

  $effect(() => {
    if (!currentKey || !list || revealed === currentKey) return;
    const target = `row:${currentKey}`;
    const at = entries.findIndex((entry) => entry.key === target);

    if (at < 0) return;
    revealed = currentKey;
    const above = entries.slice(0, at).reduce((sum, entry) => sum + (entry.kind === "heading" ? HEADING : ROW), 0);
    const node = list;

    untrack(() => revealRow(node, target, above));
  });
</script>

{#snippet heading(entry: Heading, copy: boolean)}
  {@const source = groupStatus?.(entry.first)}
  <div
    class="sidebar-row-padding flex h-9 min-w-0 items-end gap-1.5 pb-1 text-sm font-medium text-zinc-500 sm:h-8 sm:text-xs dark:text-zinc-400"
  >
    {#if headingLead}<span class="flex h-5 shrink-0 items-center sm:h-4">{@render headingLead(entry.first)}</span>{/if}
    <h3 class="min-w-0 flex-1">
      <!-- The full width gives the cut's second half a definite share: left to its content, a wide half is clipped. -->
      {#if headingCut === "middle"}<MiddleTruncatedText
          text={entry.label}
          hint={!copy}
          class="w-full"
        />{:else}<TruncatedText text={entry.label} />{/if}
    </h3>
    {#if source}
      {@const icon = source.tone === "warning" ? "exclamation-triangle" : "information-circle"}
      {@const tone =
        source.tone === "warning" ? "text-amber-600 dark:text-amber-400" : "text-sky-600 dark:text-sky-400"}
      {#if copy || !onstatus}
        <span class={["grid size-5 shrink-0 place-items-center sm:size-4", tone]}
          ><Icon name={icon} size="sm" tone="inherit" label={copy ? undefined : source.label} /></span
        >
      {:else}
        <button
          type="button"
          class={[
            "relative grid size-5 shrink-0 place-items-center rounded-md focus-ring hover:bg-hover sm:-my-0.5",
            tone,
          ]}
          aria-label={source.label}
          onclick={onstatus}
          {@attach tooltip(source.label)}
        >
          <Icon name={icon} size="sm" tone="inherit" /><TouchTarget size="sm" />
        </button>
      {/if}
    {/if}
  </div>
{/snippet}

{#snippet placeholder(count: number, titled: boolean)}
  <Delayed ms={200}>
    <div class="grid gap-1">
      {#if titled}<div class="sidebar-row-padding flex h-9 items-end pb-1.5 sm:h-8">
          <Skeleton class="h-3 w-2/5" />
        </div>{/if}
      {#each { length: count }, index (index)}
        <div class="sidebar-row-padding flex items-start gap-2 py-2">
          <Skeleton class="mt-0.5 size-4 shrink-0 rounded-full" />
          <div class="grid flex-1 gap-2"><Skeleton class="h-3.5 w-4/5" /><Skeleton class="h-3 w-1/2" /></div>
        </div>
      {/each}
    </div>
  </Delayed>
{/snippet}

<div class={["grid min-w-0 gap-1", className]}>
  {#if status === "error"}
    <Alert tone="error" title={errorTitle}>
      {error || "Check the connection, then retry."}
      {#snippet actions()}<Button size="sm" onclick={onretry}>Retry</Button>{/snippet}
    </Alert>
  {/if}
  {#if waiting && !rows.length}
    <div role="status" aria-label="Loading">
      {#if pending}{@render placeholder(3, false)}{:else}{@render placeholder(5, true)}{/if}
    </div>
  {:else if status === "ready" && !rows.length}
    {@render empty()}
  {:else if rows.length}
    <div
      bind:this={list}
      class="tracked-rows relative min-w-0 transition-opacity duration-(--duration-quick) ease-in-out data-pending:opacity-60 motion-reduce:transition-none"
      data-pending={dim || undefined}
      aria-busy={pending || undefined}
      {@attach rowNav}
    >
      <div class="pointer-events-none sticky top-0 z-10 h-0" aria-hidden="true">
        {#if pinned}
          <div class="absolute inset-x-0 top-0 bg-(--tracked-surface,var(--color-panel))">
            {@render heading(pinned, true)}
          </div>
        {/if}
      </div>
      <WindowedList
        items={entries}
        key={(entry) => entry.key}
        group={(entry) => entry.kind}
        estimate={(kind) => (kind === "heading" ? HEADING : ROW)}
        ontop={group ? (entry) => (top = entry) : undefined}
      >
        {#snippet row(entry)}
          {#if entry.kind === "heading"}{@render heading(entry, false)}{:else}{@render renderRow(entry.row)}{/if}
        {/snippet}
      </WindowedList>
    </div>
  {/if}
  {#if hasMore && !pending && (rows.length || status === "ready")}
    <div class="sidebar-row-padding py-1">
      <Button variant="ghost" size="sm" loading={loadingMore} onclick={onmore}>Load more</Button>
    </div>
  {/if}
</div>

<style>
  /* A row brought into view by focus or a link stops below the pinned heading. */
  .tracked-rows :global([data-row-key]) {
    scroll-margin-top: 2.25rem;
  }
</style>
