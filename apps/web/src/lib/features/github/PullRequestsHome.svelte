<script lang="ts">
  import ListHome, { type ListHomeCopy } from "#lib/features/tracked/ListHome.svelte";
  import type { NoticeHandlers } from "#lib/features/tracked/source-groups.ts";
  import {
    clearPullRequestFilters,
    pullRequestFeed,
    pullRequestListFacts,
    pullRequestNoticeGroups,
  } from "./pull-request-feed.svelte.ts";

  /**
   * The Pull requests page while no pull request is chosen. The page says the one
   * thing that applies: it is loading, it failed, GitHub or a project is missing, repositories need the owner,
   * nothing matches, nothing is open, or a pull request can be chosen.
   */
  let { loading = false }: { loading?: boolean } = $props();

  const feed = pullRequestFeed;

  const copy: ListHomeCopy = {
    loading: "Loading pull requests…",
    error: { title: "Couldn't load pull requests", description: "Check the connection, then retry." },
    connect: {
      title: "GitHub access needed",
      description: "Choose a GitHub account to see which changes need your review.",
      href: "/connectors/github",
      label: "Connect GitHub",
    },
    noSources: {
      title: "No projects with GitHub repositories",
      description: "Add a project from a GitHub repository to see which changes need your review.",
      href: "/projects",
      label: "Open Projects",
    },
    blocked: {
      title: "Pull requests may be missing",
      description: "Canopy couldn't read every repository. Fix what's listed below, then retry.",
    },
    noMatches: {
      title: "No pull requests match these filters",
      description: "Try another state, project or repository.",
    },
    empty: {
      title: "No open pull requests",
      description: "A workflow can start a thread to investigate the next failed GitHub check.",
      href: "/explore?task=investigate-checks",
      label: "Preview workflow",
    },
    choose: {
      title: "Choose a pull request",
      description: "Select one in the sidebar to see its checks, reviews and changes.",
    },
  };

  const facts = $derived(pullRequestListFacts());
  const groups = $derived(pullRequestNoticeGroups());

  const handlers: NoticeHandlers = {
    onretry: (sourceIds) => void feed.retry(sourceIds),
    onclear: (keys) => clearPullRequestFilters(keys),
  };
</script>

<ListHome
  icon="git-pull-request"
  facts={{
    loading,
    status: feed.status,
    rows: feed.rows.length,
    pending: feed.pending,
    needsAccount: facts.needsAccount,
    noSources: facts.noSources,
    filtered: facts.filtered,
    blocked: groups.some((group) => group.severity === "action" && !group.quiet),
  }}
  {copy}
  error={feed.error}
  {groups}
  {handlers}
  retrying={feed.manual}
  onclear={() => clearPullRequestFilters([], { query: true })}
/>
