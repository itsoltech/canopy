<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui, type github } from "@canopy/contracts";
  import { splitId } from "@canopy/domain/computers";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { threadPlaces, type ThreadPlace } from "#lib/features/tracked/start-thread.ts";
  import { newThreadSeed } from "#lib/features/threads/new-thread-seed.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import DisabledControlHint from "#lib/shared/ui/DisabledControlHint.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { inLoadedList, listedPullRequest, lookUpPullRequest, pullRequestLookup } from "./pull-request-feed.svelte.ts";

  /**
   * The title bar of a pull request page: `Pull requests / {repository} #{number}` and its thread action. Linked
   * threads open from it; without one, `Review in thread` starts a thread in a workspace of the repository on the
   * pull request's computer, and links it once the thread exists. It waits until that workspace is known. Thread
   * actions need the Threads module.
   */
  let { id, snapshot }: { id: string; snapshot: github.PullRequestSnapshot | undefined } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  const ref = $derived(snapshot?.summary?.ref);

  // Plain values: a snapshot update with the same pull request reads nothing again.
  const repositoryName = $derived(ref?.repositoryName ?? "");
  const repositoryId = $derived(ref?.repositoryId ?? "");
  const number = $derived(ref?.number ?? 0);
  const target = $derived(repositoryName && number ? { id, repositoryName, repositoryId, number } : undefined);

  const listed = $derived(!!target && inLoadedList(target));

  // A row missing from the loaded list (never there, or gone after a filter change or a refresh) is read on its own.
  $effect(() => {
    if (repositoryName && number && !listed) return lookUpPullRequest({ id, repositoryName, repositoryId, number });
  });

  const row = $derived(listedPullRequest(id, target));
  const lookup = $derived(pullRequestLookup(id));
  const threadsOn = $derived(!settings.loaded || settings.moduleEnabled("threads"));
  const threads = $derived(row?.linkedThreadIds ?? []);
  const places = $derived(threadPlaces(row?.workspaces ?? []));
  const url = $derived(ref ? `https://github.com/${ref.repositoryName}/pull/${ref.number}` : "");

  const reviewBlocked = $derived.by(() => {
    if (!threadsOn) return "Turn on Threads to review in a thread.";

    if (!target) return "Finding the workspaces of this repository.";

    if (row && !places.length) return "No workspace uses this repository. Add one in Projects.";

    if (row) return undefined;

    switch (lookup?.status) {
      case "missing":
        return "No workspace uses this repository. Add one in Projects.";
      case "incomplete":
        return "Canopy couldn't read every repository. Reload the page to try again.";
      case "error":
        return "Couldn't read where this repository is used. Reload the page to try again.";
      default:
        return "Finding the workspaces of this repository.";
    }
  });

  const threadTitle = (threadId: string) => overview.threads.get(threadId)?.title || "Untitled thread";
  const threadHref = (threadId: string) => `/threads/${encodeURIComponent(threadId)}`;

  /** A mention needs this gateway's account for the repository; elsewhere the message names the URL instead. */
  function mention(): ui.IssueSearchMatch | undefined {
    const summary = snapshot?.summary;

    if (!ref || !summary || !snapshot?.accountId || splitId(id).node) return undefined;

    return create(ui.IssueSearchMatchSchema, {
      accountId: snapshot.accountId,
      provider: "github",
      key: `${ref.repositoryName}#${ref.number}`,
      title: summary.title,
      url,
      status: summary.state,
      pullRequest: true,
    });
  }

  function review(place: ThreadPlace | undefined) {
    if (reviewBlocked || !place || !url) return;
    const issue = mention();

    const seed = {
      lead: "Review ",
      ...(issue ? { issue } : { text: url }),
      link: { url, workspaceIds: places.map((entry) => entry.workspaceId) },
    };

    void newThreadSeed.open(seed, capabilities?.clientPreferencesScope ?? "", place);
  }
</script>

{#snippet actions()}
  {#if threads.length && !threadsOn}
    <DisabledControlHint reason="Turn on Threads to open a linked thread." label="Open thread">
      <Button icon="chat-bubble-left-right" disabled>Open thread</Button>
    </DisabledControlHint>
  {:else if threads.length === 1}
    <ButtonLink href={threadHref(threads[0] ?? "")} icon="chat-bubble-left-right">Open thread</ButtonLink>
  {:else if threads.length > 1}
    <DropdownMenu label="Linked threads" placement="bottom-end">
      {#snippet trigger(props)}<Button icon="chat-bubble-left-right" {...props}>Open thread</Button>{/snippet}
      {#each threads as threadId (threadId)}
        <MenuItem href={threadHref(threadId)}>{threadTitle(threadId)}</MenuItem>
      {/each}
    </DropdownMenu>
  {:else if places.length > 1 && !reviewBlocked}
    <DropdownMenu label="Review in thread" placement="bottom-end">
      {#snippet trigger(props)}<Button icon="chat-bubble-left-right" {...props}>Review in thread</Button>{/snippet}
      {#each places as place (place.workspaceId)}
        <MenuItem onselect={() => review(place)}>{place.label}</MenuItem>
      {/each}
    </DropdownMenu>
  {:else}
    <DisabledControlHint reason={reviewBlocked} label="Review in thread">
      <Button icon="chat-bubble-left-right" disabled={!!reviewBlocked} onclick={() => review(places[0])}
        >Review in thread</Button
      >
    </DisabledControlHint>
  {/if}
{/snippet}

<TopBar {actions}>
  <Crumb href="/pull-requests">Pull requests</Crumb>
  <Crumb>{ref ? `${ref.repositoryName} #${ref.number}` : "Pull request"}</Crumb>
</TopBar>
{#if threadsOn && threads.length > 1}
  <div
    class="flex min-w-0 shrink-0 items-center gap-2 px-4 pb-2 text-sm/5 text-zinc-500 sm:px-6 sm:text-xs/5 dark:text-zinc-400"
  >
    <span class="shrink-0">Linked threads</span>
    <ul role="list" class="flex min-w-0 flex-1 gap-1 overflow-x-auto">
      {#each threads as threadId (threadId)}
        <li class="min-w-0 shrink-0">
          <a
            href={threadHref(threadId)}
            class="block max-w-48 truncate rounded-md px-1.5 py-0.5 text-zinc-700 focus-ring hover:bg-zinc-950/5 dark:text-zinc-300 dark:hover:bg-white/5"
            >{threadTitle(threadId)}</a
          >
        </li>
      {/each}
      {#if (row?.linkedThreadCount ?? 0) > threads.length}
        <li class="shrink-0 px-1.5 py-0.5 tabular-nums">+{(row?.linkedThreadCount ?? 0) - threads.length}</li>
      {/if}
    </ul>
  </div>
{/if}
