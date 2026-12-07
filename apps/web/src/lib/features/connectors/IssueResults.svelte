<script lang="ts">
  import SourceNotices from "#lib/features/tracked/SourceNotices.svelte";
  import TrackedList from "#lib/features/tracked/TrackedList.svelte";
  import { issueFeed, issueFiltered, issueRowKey } from "./issue-feed.svelte.ts";
  import { issueGroupKey, issueGroupNames, issueNotices } from "./issue-groups.ts";
  import IssueListRow from "./IssueListRow.svelte";
  import type { IssueRow } from "./issues-api.ts";

  /**
   * The issue list below its filters, in the sidebar and on the narrow page: notices about accounts that could not be
   * read in full, then the rows by account. Each account's site on each computer is its own group; names that repeat
   * say the site or the computer.
   */
  let { currentKey }: { currentKey?: string | undefined } = $props();

  const feed = issueFeed;
  const filtered = $derived(issueFiltered(feed.filters) || !!feed.filters.query.trim());
  const names = $derived(issueGroupNames(feed.rows, feed.sources, feed.homes));
  const notices = $derived(issueNotices(feed.sources, feed.homes, names));

  const groupKey = (row: IssueRow) => issueGroupKey(row.homeId, row.source);
  const group = (row: IssueRow) => names.get(groupKey(row)) || "Other issues";

  const emptyText = $derived.by(() => {
    if (filtered) return "No issues match these filters.";

    if (!feed.sources.length && !feed.homes.some((home) => home.state !== "ready"))
      return "No connected account lists issues yet.";

    return notices.length ? "No open issues in the accounts Canopy could read." : "No open issues.";
  });
</script>

<SourceNotices {notices} items="issues" class="sidebar-row-padding pb-2" />
<TrackedList
  rows={feed.rows}
  key={issueRowKey}
  {group}
  {groupKey}
  status={feed.status}
  error={feed.error}
  errorTitle="Couldn't load issues"
  hasMore={!!feed.nextCursor}
  loadingMore={feed.loadingMore}
  onmore={() => void feed.more()}
  onretry={() => void feed.refresh()}
>
  {#snippet row(value)}<IssueListRow row={value} current={issueRowKey(value) === currentKey} />{/snippet}
  {#snippet empty()}
    <p class="sidebar-row-padding py-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">{emptyText}</p>
  {/snippet}
</TrackedList>
