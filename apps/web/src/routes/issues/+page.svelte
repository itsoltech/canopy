<script lang="ts">
  import { untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import IssueDetail from "#lib/features/connectors/IssueDetail.svelte";
  import IssueFilterMenu from "#lib/features/connectors/IssueFilterMenu.svelte";
  import IssueMissing from "#lib/features/connectors/IssueMissing.svelte";
  import IssueResults from "#lib/features/connectors/IssueResults.svelte";
  import IssuesHome from "#lib/features/connectors/IssuesHome.svelte";
  import {
    chosenIssue,
    issueFeed,
    issueMemory,
    issueNoAccounts,
    IssuePane,
    issueRowKey,
    missingIssue,
  } from "#lib/features/connectors/issue-feed.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ConnectPrompt from "#lib/features/tracked/ConnectPrompt.svelte";
  import ListStatusBar from "#lib/features/tracked/ListStatusBar.svelte";
  import TrackedPane from "#lib/features/tracked/TrackedPane.svelte";
  import TrackedToolbar from "#lib/features/tracked/TrackedToolbar.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";

  /**
   * The Issues view. `?issue=` (with `home=` for a linked computer's issue) chooses one: it shows once a loaded page
   * has it. One not found says why with the step that may find it; the choice leaves the address only once a full read
   * of every state, account and page confirms the issue is gone. Without a choice, from `lg` the sidebar lists the
   * issues and the page asks to pick one; below it the page lists them itself.
   */
  const capabilities = useGatewayCapabilities();
  const listed = $derived(capabilities ? capabilities.confirms("/issues") : true);
  const feed = issueFeed;
  const wide = new MediaQuery("(min-width: 64rem)");
  const overview = useOverview();
  const pane = new IssuePane(() => overview.projectChoices);

  const issueKey = $derived(page.url.searchParams.get("issue") ?? "");
  const homeId = $derived(page.url.searchParams.get("home") ?? "");
  const chosen = $derived(issueKey && listed ? chosenIssue(homeId, issueKey) : undefined);

  /** Pages read past the first on their own to find an issue opened by its address, such as after a reload. */
  const LOOKUP_PAGES = 3;
  let lookupPages = $state(0);

  /** The issue whose absence a fresh first page has been read for: a list read before it was chosen can't confirm it. */
  let rechecked = "";

  const settled = $derived(feed.status === "ready" && !feed.refreshing && !feed.loadingMore);

  const missing = $derived(
    issueKey && !chosen && listed === true && settled ? missingIssue(homeId, lookupPages < LOOKUP_PAGES) : undefined,
  );

  // A silent refresh can retain a later page. Read it again before showing its thread history.
  const retained = $derived(chosen && !issueMemory.histories.has(chosen.row) && !!feed.nextCursor && !feed.lastError);
  const looking = $derived((missing === "more" || retained) && settled && lookupPages < LOOKUP_PAGES);

  // A chosen issue still being looked for; a failed read shows the list and its Retry instead.
  const pending = $derived(!!issueKey && !chosen && feed.status !== "error" && (!missing || looking));
  const shown = $derived(missing && missing !== "gone" && !looking ? missing : undefined);

  $effect(() => {
    if (listed) return feed.use();
  });

  // The row last shown stays while a refresh or a filter drops it from the list.
  $effect(() => {
    if (chosen?.listed) issueMemory.opened = chosen.row;
  });

  // Another issue or other filters look again from the first page.
  $effect(() => {
    void [issueKey, homeId, feed.filters];
    lookupPages = 0;
  });

  // An issue no loaded page has: read a few more pages; drop the choice once a full read after choosing it says it is
  // gone.
  $effect(() => {
    const key = `${homeId}\n${issueKey}`;

    if (missing === "gone" && rechecked !== key) {
      rechecked = key;
      untrack(() => void feed.refresh());
    } else if (missing === "gone") void goto("/issues", { replaceState: true });
    else if (looking)
      untrack(() => {
        lookupPages++;
        void feed.more();
      });
  });

  usePageTitle(() => (chosen ? ["Issues", chosen.row.key] : ["Issues"]));
</script>

{#snippet menu()}<IssueFilterMenu {pane} />{/snippet}

{#snippet toolbar()}
  <TrackedToolbar
    bind:query={() => feed.filters.query, (query) => feed.setFilters({ query })}
    bind:menuOpen={pane.menuOpen}
    label="Search issues"
    filterLabel="Filter issues"
    model={pane.model}
    filters={feed.filters}
    onchange={(next) => pane.setFilters(next)}
    refreshing={feed.manual}
    onrefresh={() => void feed.refresh()}
    {menu}
  />
{/snippet}

{#snippet status()}
  <ListStatusBar
    bind:open={pane.statusOpen}
    items="issues"
    loading={listed === undefined || (!feed.rows.length && (feed.status === "loading" || feed.status === "idle"))}
    syncing={feed.syncing}
    manual={feed.manual}
    failed={!!feed.lastError}
    freshness={feed.freshness}
    groups={pane.groups}
    handlers={pane.handlers}
  />
{/snippet}

{#snippet update()}
  <EmptyState
    icon="circle-dot"
    title="Update Canopy on your gateway"
    description="This gateway can't list issues. Mention an issue in a thread's message instead."
  />
{/snippet}

{#if listed && chosen}
  {#key issueRowKey(chosen.row)}<IssueDetail item={chosen.row} narrow={!wide.current} />{/key}
{:else if wide.current}
  <ModulePage title="Issues">
    {#if listed === false}{@render update()}{:else if shown}<IssueMissing reason={shown} {homeId} />{:else}<IssuesHome
        loading={listed === undefined || pending}
      />{/if}
  </ModulePage>
{:else}
  <div class="flex h-full min-h-0 flex-col">
    <TopBar>
      {#if (pending || shown) && listed !== false}
        <li class="flex shrink-0"><IconButtonLink href="/issues" icon="arrow-left" label="Back to issues" /></li>
        <Crumb class="not-first:before:hidden">Issue</Crumb>
      {:else}
        <Crumb>Issues</Crumb>
      {/if}
    </TopBar>
    {#if listed === false}
      <div class="p-4">{@render update()}</div>
    {:else if shown}
      <div class="p-4"><IssueMissing reason={shown} {homeId} /></div>
    {:else if pending}
      <div class="p-4" role="status" aria-label="Loading"><Skeleton class="h-40 w-full rounded-xl" /></div>
    {:else}
      <TrackedPane variant="page" label="Issues" {toolbar} {status}>
        {#if listed && issueNoAccounts()}
          <ConnectPrompt
            icon="circle-dot"
            title="Connect an account to see issues"
            description="Canopy lists issues from your Linear, Jira and GitHub accounts."
            href="/connectors"
            label="Open Connectors"
          />
        {:else}
          <IssueResults {pane} loading={listed === undefined} />
        {/if}
      </TrackedPane>
    {/if}
  </div>
{/if}
