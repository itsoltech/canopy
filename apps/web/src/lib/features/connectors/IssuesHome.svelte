<script lang="ts">
  import { findTask, taskHref } from "#lib/features/explore/catalog.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ListHome, { type ListHomeCopy, type ListHomeFacts } from "#lib/features/tracked/ListHome.svelte";
  import { ISSUE_FILTERS, issueFeed, issueFiltered, issueNoAccounts, IssuePane } from "./issue-feed.svelte.ts";

  /**
   * The Issues page without a chosen issue. It asks to pick one or says what the list
   * needs (an account, other filters, a retry). An empty list with computers or accounts it couldn't read shows their
   * fixes here too, since the sidebar may be closed.
   */
  let { loading = false }: { loading?: boolean } = $props();

  const feed = issueFeed;
  const overview = useOverview();

  // The filter menu lives in the sidebar: no notice here offers to open it.
  const pane = new IssuePane(() => overview.projectChoices, { menu: false });
  const filtered = $derived(issueFiltered(feed.filters) || !!feed.filters.query.trim());
  const counted = $derived(pane.groups.filter((group) => !group.quiet));
  const filterGapsOnly = $derived(counted.length > 0 && counted.every((group) => group.kind === "filter"));

  const workflow = $derived.by(() => {
    if (feed.sources.some(({ source }) => source?.provider === "github")) return findTask("triage-issues");

    if (feed.sources.some(({ source }) => source?.provider === "atlassian")) return findTask("plan-jira");
  });

  const facts: ListHomeFacts = $derived({
    loading,
    status: feed.status,
    rows: feed.rows.length,
    pending: feed.pending,
    needsAccount: issueNoAccounts(),
    noSources: false,
    filtered,
    blocked: counted.length > 0,
  });

  const copy: ListHomeCopy = $derived({
    loading: "Loading issues…",
    error: { title: "Couldn't load issues", description: "Check the connection, then retry." },
    connect: {
      title: "No issue tracker connected",
      description: "Connect Linear, Jira or GitHub to find open bugs assigned to you.",
      href: "/connectors",
      label: "Open Connectors",
    },
    noSources: { title: "No connected account lists issues yet" },
    blocked: {
      title: "Issues may be missing",
      description: filterGapsOnly
        ? "Some accounts can't apply these filters."
        : "Canopy couldn't read everything. Fix what's listed below, then retry.",
    },
    noMatches: { title: "No issues match these filters", description: "Try another state, project or account." },
    empty: {
      title: "No open issues",
      description: workflow?.message ?? "Turn a sample bug report into a test plan.",
      href: taskHref(workflow?.id ?? "bug-report"),
      label: workflow ? "Preview workflow" : "View example",
    },
    choose: {
      title: "Choose an issue",
      description: "Select one in the sidebar to see its details and start a thread.",
    },
  });
</script>

<ListHome
  icon="circle-dot"
  {facts}
  {copy}
  error={feed.error}
  groups={pane.groups}
  handlers={pane.handlers}
  retrying={feed.manual}
  onclear={() => pane.setFilters(ISSUE_FILTERS)}
/>
