<script lang="ts">
  import ListBlocked from "#lib/features/tracked/ListBlocked.svelte";
  import { sourceReading } from "#lib/features/tracked/source-groups.ts";
  import TrackedList from "#lib/features/tracked/TrackedList.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ConnectorIcon from "./ConnectorIcon.svelte";
  import {
    ISSUE_FILTERS,
    issueFeed,
    issueFiltered,
    issueNoAccounts,
    issueRowKey,
    type IssuePane,
  } from "./issue-feed.svelte.ts";
  import { issueGroupKey } from "./issue-groups.ts";
  import IssueListRow from "./IssueListRow.svelte";
  import IssuesHome from "./IssuesHome.svelte";
  import type { IssueRow } from "./issues-api.ts";

  /**
   * The rows of the issue list, in the sidebar and on the narrow page, by account: each account's site on each
   * computer is its own group under its tracker's mark, and names that repeat say the site or the computer. What
   * could not be read shows in the status bar; only an empty list that needs the owner shows the fix here.
   */
  let {
    variant = "sidebar",
    pane,
    currentKey,
    loading = false,
  }: {
    variant?: "sidebar" | "page";
    pane: IssuePane;
    currentKey?: string | undefined;
    /** The caller does not know yet whether the gateway lists issues. */
    loading?: boolean;
  } = $props();

  const feed = issueFeed;
  const filtered = $derived(issueFiltered(feed.filters) || !!feed.filters.query.trim());
  const reading = $derived(feed.sources.some((entry) => sourceReading(entry.status)));
  const blocked = $derived(pane.groups.some((group) => group.severity === "action" && !group.quiet));

  const groupKey = (row: IssueRow) => issueGroupKey(row.homeId, row.source);
  const group = (row: IssueRow) => pane.groupNames.get(groupKey(row)) || "Other issues";

  const emptyText = $derived.by(() => {
    if (filtered) return "No issues match these filters.";

    if (!feed.sources.length && feed.homes.every((home) => home.state === "ready"))
      return "No connected account lists issues yet.";

    if (reading) return "Canopy is still reading some accounts. The list updates when they finish.";

    return pane.groups.some((entry) => !entry.quiet)
      ? "No open issues in the accounts Canopy could read."
      : "No open issues.";
  });
</script>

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
  pending={feed.pending}
  {loading}
  {currentKey}
  groupStatus={(row) => pane.headings.get(groupKey(row))}
  onstatus={() => (pane.statusOpen = true)}
>
  {#snippet headingLead(first)}
    <span class="flex [&_svg]:size-3.5"><ConnectorIcon type={first.source?.provider ?? ""} /></span>
  {/snippet}
  {#snippet row(value)}<IssueListRow row={value} current={issueRowKey(value) === currentKey} />{/snippet}
  {#snippet empty()}
    {#if variant === "page" && !feed.nextCursor && (issueNoAccounts() || (!filtered && !reading && !pane.groups.length))}
      <IssuesHome />
    {:else if blocked && !filtered}
      <ListBlocked
        items="issues"
        groups={pane.groups}
        handlers={pane.handlers}
        retrying={feed.manual}
        onshowall={() => (pane.statusOpen = true)}
        class="sidebar-row-padding"
      />
    {:else}
      <div class="sidebar-row-padding grid justify-items-start gap-1 py-2">
        <p class="text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">{emptyText}</p>
        {#if filtered}
          <Button variant="ghost" size="sm" onclick={() => pane.setFilters(ISSUE_FILTERS)}>Clear filters</Button>
        {/if}
      </div>
    {/if}
  {/snippet}
</TrackedList>
