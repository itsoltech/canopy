<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import ListBlocked from "#lib/features/tracked/ListBlocked.svelte";
  import type { NoticeGroup, NoticeHandlers } from "#lib/features/tracked/source-groups.ts";
  import TrackedList, { type GroupStatus } from "#lib/features/tracked/TrackedList.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import type { ProjectPullRequest } from "./api.ts";
  import {
    clearPullRequestFilters,
    listedPullRequest,
    pullRequestFeed,
    pullRequestListFacts,
    pullRequestOpener,
    pullRequestRowKey,
  } from "./pull-request-feed.svelte.ts";
  import PullRequestListRow from "./PullRequestListRow.svelte";
  import PullRequestsHome from "./PullRequestsHome.svelte";

  /**
   * The pull request rows by repository, in the sidebar and on the narrow page. A repository listed by several
   * computers names the computer too, and a heading whose repository was not read in full opens the list's status.
   * What could not be read shows in the status bar; only an empty list that sources block shows it here, and only
   * without filters: with them the list says nothing matches and offers to clear them.
   */
  let {
    variant,
    currentId,
    groups,
    handlers,
    loading = false,
    onstatus,
  }: {
    variant: "sidebar" | "page";
    currentId?: string | undefined;
    /** Why rows may be missing, most urgent first. */
    groups: readonly NoticeGroup[];
    handlers: NoticeHandlers;
    /** The gateway's capabilities are not known yet. */
    loading?: boolean;
    /** Opens the list's status panel. */
    onstatus: () => void;
  } = $props();

  const feed = pullRequestFeed;

  // Leaving the page drops a resolve still running: coming back to the same address must not let it act.
  beforeNavigate(() => pullRequestOpener.cancel());

  const facts = $derived(pullRequestListFacts());
  const current = $derived(currentId ? listedPullRequest(currentId) : undefined);
  const currentKey = $derived(current && pullRequestRowKey(current));
  const homeLabels = $derived(new Map(feed.homes.map((home) => [home.homeId, home.label])));
  const repositoryOf = (homeId: string, name: string) => `${homeId}\n${name.toLowerCase()}`;

  const shared = $derived.by(() => {
    const homes = new Map<string, Set<string>>();

    for (const row of feed.rows) {
      const name = row.repositoryName.toLowerCase();
      homes.set(name, (homes.get(name) ?? new Set()).add(row.homeId));
    }

    return new Set([...homes].flatMap(([name, ids]) => (ids.size > 1 ? [name] : [])));
  });

  const group = (row: ProjectPullRequest) =>
    shared.has(row.repositoryName.toLowerCase())
      ? `${row.repositoryName} · ${homeLabels.get(row.homeId) || "This computer"}`
      : row.repositoryName;

  /** How each repository answered: the source that read the least wins. */
  const statuses = $derived.by(() => {
    const worst = new Map<string, GroupStatus>();
    const partial = new Set(["ready", "partial", "refreshing", "rate_limited"]);

    for (const source of feed.sources) {
      const status = source.status;

      if (!status || (status.state === "ready" && !status.diagnostics.length)) continue;
      const key = repositoryOf(source.homeId, source.repositoryName);
      const warning = !partial.has(status.state);

      if (worst.get(key)?.tone === "warning" && !warning) continue;

      const label = warning
        ? `${source.repositoryName}: some pull requests may be missing. Show list status`
        : `${source.repositoryName}: listed in part. Show list status`;

      worst.set(key, { tone: warning ? "warning" : "info", label });
    }

    return worst;
  });

  const blocked = $derived(groups.some((notice) => notice.severity === "action" && !notice.quiet));

  const emptyText = $derived.by(() => {
    if (facts.filtered) return "No pull requests match these filters.";

    if (facts.reading) return "Canopy is still reading some repositories. The list updates when they finish.";

    if (facts.noSources) return "No project uses a GitHub repository yet.";

    return groups.length ? "No open pull requests in the repositories Canopy could read." : "No open pull requests.";
  });
</script>

<TrackedList
  rows={feed.rows}
  key={pullRequestRowKey}
  {group}
  groupKey={(row) => repositoryOf(row.homeId, row.repositoryName)}
  headingCut="middle"
  groupStatus={(row) => statuses.get(repositoryOf(row.homeId, row.repositoryName))}
  {onstatus}
  status={feed.status}
  error={feed.error}
  errorTitle="Couldn't load pull requests"
  hasMore={!!feed.nextCursor}
  loadingMore={feed.loadingMore}
  pending={feed.pending}
  {loading}
  {currentKey}
  onmore={() => void feed.more()}
  onretry={() => void feed.refresh()}
>
  {#snippet row(value)}
    <PullRequestListRow
      row={value}
      involvement={feed.filters.involvement}
      current={pullRequestRowKey(value) === currentKey}
      loading={pullRequestOpener.pending === pullRequestRowKey(value)}
      onactivate={(target) => void pullRequestOpener.open(target)}
    />
  {/snippet}
  {#snippet empty()}
    {#if blocked && !facts.filtered}
      <ListBlocked
        items="pull requests"
        {groups}
        {handlers}
        retrying={feed.manual}
        onshowall={onstatus}
        class="sidebar-row-padding"
      />
    {:else if variant === "page" && !facts.filtered && !facts.reading && !groups.length && !feed.nextCursor}
      <PullRequestsHome />
    {:else}
      <div class="sidebar-row-padding grid justify-items-start gap-1 py-2">
        <p class="text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">{emptyText}</p>
        {#if facts.filtered}
          <Button
            data-guide="pr-clear"
            variant="ghost"
            size="sm"
            onclick={() => clearPullRequestFilters([], { query: true })}>Clear filters</Button
          >
        {/if}
      </div>
    {/if}
  {/snippet}
</TrackedList>
