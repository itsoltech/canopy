<script lang="ts">
  import type { connectors, ui } from "@canopy/contracts";
  import { checkLook } from "@canopy/domain/github-pr";
  import { pendingTurnLabel, workState } from "@canopy/domain/thread-activity";
  import CheckStateIcon from "#lib/features/github/CheckStateIcon.svelte";
  import PullRequestState from "#lib/features/github/PullRequestState.svelte";
  import { pullRequestHref } from "#lib/features/github/presentation.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";

  let { history }: { history: connectors.IssueThreadHistory } = $props();
  const overview = useOverview();

  function stateLabel(status: string, live?: ui.Thread) {
    if (status === "archived") return "Archived";
    const activity = live && workState(live);

    if (activity === "asks") return "Asking agent";

    if (activity === "needs" || status === "waiting_input") return "Needs input";

    if (activity === "starting" || status === "creating") return pendingTurnLabel(live?.status ?? status);

    if (status === "running") return "Working";

    if (activity === "background") return "Background task";

    if (status === "failed") return "Failed";

    if (status === "interrupted") return "Interrupted";

    return "Idle";
  }
</script>

<SettingsGroup title="Linked threads">
  {#each history.threads as thread (thread.threadId)}
    {@const live = overview.threads.get(thread.threadId)}
    {@const title = live?.title || thread.title || "Untitled thread"}
    {@const status = live?.status || thread.status}
    {@const state = stateLabel(status, live)}
    {@const head = live?.worktree ?? live?.checkoutHead}
    {@const branch = head ? head.branch : thread.branch}
    {@const action = status === "archived" ? "View thread" : "Continue"}
    {#if !live?.deletedAt}
      <div class="grid min-w-0 gap-2 px-4 py-3.5 text-sm/5 text-zinc-600 dark:text-zinc-400">
        <div class="flex min-w-0 items-center gap-3">
          <div class="min-w-0 flex-1">
            <h3 class="line-clamp-2 text-base/6 font-medium wrap-anywhere text-zinc-950 sm:text-sm/6 dark:text-white">
              {title}
            </h3>
            <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span class="flex min-w-0 items-center gap-1.5">
                {#key state}<span class="shrink-0" in:swap>{state}</span>{/key}
                {#if thread.projectLabel}
                  <span aria-hidden="true">·</span>
                  <TruncatedText text={thread.projectLabel} />
                {/if}
              </span>
              {#if branch}
                <span class="flex min-w-0 items-center gap-1">
                  <Icon name="git-branch" size="sm" class="shrink-0" />
                  <span class="sr-only">Branch</span>
                  <TruncatedText text={branch} class="font-mono sm:text-xs/5" />
                </span>
              {/if}
            </div>
          </div>
          <ButtonLink
            size="sm"
            href={`/threads/${encodeURIComponent(thread.threadId)}`}
            aria-label={`${action} ${title}`}>{action}</ButtonLink
          >
        </div>
        {#if thread.pullRequests.length}
          <ul role="list" aria-label="Pull requests" class="grid min-w-0">
            {#each thread.pullRequests as link (link.summary?.ref?.id)}
              {@const summary = link.summary}
              {@const ref = summary?.ref}
              {#if summary && ref}
                {@const checks = checkLook(summary.checksState)}
                <li class="min-w-0">
                  <a
                    class="-mx-1.5 flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-1.5 py-1 focus-ring hover:bg-zinc-950/4 dark:hover:bg-white/5 pointer-coarse:min-h-11"
                    href={pullRequestHref(thread.threadId, ref.id)}
                  >
                    <span class="flex min-w-0 items-center gap-2">
                      <PullRequestState state={summary.state} />
                      <span class="flex min-w-0 items-center">
                        <TruncatedText text={ref.repositoryName} class="max-w-48" />
                        <span class="shrink-0 tabular-nums">#{ref.number}</span>
                      </span>
                    </span>
                    <TruncatedText
                      text={summary.title}
                      class="order-last basis-full text-zinc-800 sm:order-none sm:flex-1 sm:basis-40 dark:text-zinc-200"
                    />
                    <span class="inline-flex items-center gap-1.5">
                      <span aria-hidden="true" class="flex"><CheckStateIcon look={checks} /></span>
                      {#key checks.label}<span in:swap
                          >{checks.label === "Checks unavailable"
                            ? checks.label
                            : `CI ${checks.label.toLowerCase()}`}</span
                        >{/key}
                      {#if link.stale}<span>(cached)</span>{/if}
                    </span>
                  </a>
                </li>
              {/if}
            {/each}
          </ul>
          {#if thread.morePullRequests}<p>Open the thread to see all pull requests.</p>{/if}
        {/if}
      </div>
    {/if}
  {/each}
  {#if history.more}<p class="px-4 py-3 text-sm/5 text-zinc-600 dark:text-zinc-400">
      Showing the first {history.threads.length} threads.
    </p>{/if}
</SettingsGroup>
