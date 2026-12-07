<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import { trackedNotices, type NoticeContext } from "#lib/features/tracked/sources.ts";
  import SourceNotices from "#lib/features/tracked/SourceNotices.svelte";
  import TrackedList from "#lib/features/tracked/TrackedList.svelte";
  import type { ProjectPullRequest } from "./api.ts";
  import {
    listedPullRequest,
    pullRequestFeed,
    pullRequestOpener,
    pullRequestRowKey,
    visiblePullRequests,
  } from "./pull-request-feed.svelte.ts";
  import PullRequestListRow from "./PullRequestListRow.svelte";

  /**
   * The pull request list below its filters, in the sidebar and on the narrow page: notices about what could not be
   * read, then the rows by repository. A repository listed by several computers names the computer too.
   */
  let { currentId }: { currentId?: string | undefined } = $props();

  const feed = pullRequestFeed;

  // Leaving the page drops a resolve still running: coming back to the same address must not let it act.
  beforeNavigate(() => pullRequestOpener.cancel());

  const rows = $derived(visiblePullRequests());
  const filtered = $derived(feed.filters.state !== "open" || !!feed.filters.query.trim() || !!feed.filters.projectId);
  const current = $derived(currentId ? listedPullRequest(currentId) : undefined);
  const currentKey = $derived(current && pullRequestRowKey(current));

  const homeLabels = $derived(new Map(feed.homes.map((home) => [home.homeId, home.label])));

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

  const context: NoticeContext = {
    items: "pull requests",
    service: "GitHub",
    access: (state, label) =>
      state === "account_required"
        ? {
            title: `Choose a GitHub account for ${label}`,
            detail: "Connect or choose an account to list its pull requests.",
          }
        : { title: `Install the GitHub App on ${label}`, detail: "Grant the app access to list its pull requests." },
    manage: { href: "/connectors/github" },
  };

  const notices = $derived(
    trackedNotices(
      feed.homes,
      feed.sources.map((source) => {
        const computer = source.homeId ? homeLabels.get(source.homeId) || "the linked computer" : undefined;

        return {
          status: source.status,
          label:
            homeLabels.size > 1 ? `${source.repositoryName} on ${computer ?? "this computer"}` : source.repositoryName,
          ...(computer && { computer }),
        };
      }),
      context,
    ),
  );

  // An empty page is only "none" when every source was read in full.
  const reading = $derived(feed.sources.some((source) => source.status?.state === "refreshing"));

  const emptyText = $derived.by(() => {
    if (feed.filters.linked && feed.rows.length) return "No pull requests here are linked to a thread.";

    if (reading) return "Canopy is still reading some repositories. Refresh in a moment.";

    if (filtered || feed.filters.linked) return "No pull requests match these filters.";

    if (!feed.sources.length && !feed.homes.some((home) => home.state !== "ready"))
      return "No project uses a GitHub repository yet.";

    return notices.length ? "No open pull requests in the repositories Canopy could read." : "No open pull requests.";
  });
</script>

<SourceNotices {notices} items="pull requests" class="sidebar-row-padding pb-2" />
<TrackedList
  {rows}
  key={pullRequestRowKey}
  {group}
  status={feed.status}
  error={feed.error}
  errorTitle="Couldn't load pull requests"
  hasMore={!!feed.nextCursor}
  loadingMore={feed.loadingMore}
  onmore={() => void feed.more()}
  onretry={() => void feed.refresh()}
>
  {#snippet row(value)}
    <PullRequestListRow
      row={value}
      current={pullRequestRowKey(value) === currentKey}
      loading={pullRequestOpener.pending === pullRequestRowKey(value)}
      onactivate={(target) => void pullRequestOpener.open(target)}
    />
  {/snippet}
  {#snippet empty()}
    <p class="sidebar-row-padding py-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">{emptyText}</p>
  {/snippet}
</TrackedList>
