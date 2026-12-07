<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { pullRequestOpenAddress, resolveProjectPullRequest } from "#lib/features/github/api.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Delayed from "#lib/shared/ui/Delayed.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";

  /**
   * Where a pull request row's link leads (a new tab, a copied link): it finds the pull request the row names and
   * replaces itself with its page. A row read only through a connector opens on GitHub instead.
   */
  type Outcome =
    | { kind: "resolving" }
    | { kind: "github"; url: string }
    | { kind: "error"; title: string; message: string; retry: boolean };

  const address = $derived(pullRequestOpenAddress(page.url.searchParams));
  let outcome = $state<Outcome>({ kind: "resolving" });
  let attempt = $state(0);

  $effect(() => {
    void attempt;
    const target = address;

    if (!target) {
      outcome = {
        kind: "error",
        title: "This link doesn't name a pull request",
        message: "Open the pull request from the list instead.",
        retry: false,
      };

      return;
    }

    const controller = new AbortController();
    outcome = { kind: "resolving" };

    resolveProjectPullRequest(target, controller.signal).then(
      async (destination) => {
        if (controller.signal.aborted) return;

        if (destination.case === "pullRequestId") {
          await goto(`/pull-requests/${encodeURIComponent(destination.value)}`, { replaceState: true });
        } else if (destination.case === "externalUrl" && URL.parse(destination.value)?.protocol === "https:") {
          outcome = { kind: "github", url: destination.value };
        } else {
          outcome = {
            kind: "error",
            title: "Couldn't find the pull request",
            message: "It may be closed to you now. Open it from the list instead.",
            retry: false,
          };
        }
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;

        const message =
          cause instanceof HttpError && cause.status < 500 ? cause.message : "Check the connection, then retry.";

        outcome = { kind: "error", title: "Couldn't open the pull request", message, retry: true };
      },
    );

    return () => controller.abort();
  });

  usePageTitle(() => [address ? `${address.repositoryName} #${address.number}` : "Pull request"]);
</script>

<div class="flex h-full min-h-0 flex-col">
  <TopBar><Crumb href="/pull-requests">Pull requests</Crumb></TopBar>
  <div class="grid min-h-0 flex-1 content-start justify-items-center overflow-y-auto p-4 sm:p-6">
    {#if outcome.kind === "resolving"}
      <div class="flex min-h-40 items-center justify-center" role="status">
        <Delayed ms={300}>
          <p class="text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">Opening the pull request…</p>
        </Delayed>
      </div>
    {:else if outcome.kind === "github"}
      {@const url = outcome.url}
      <EmptyState
        icon="git-pull-request"
        title="This pull request opens on GitHub"
        description="Canopy reads it through a connected account, so its page is on GitHub."
      >
        {#snippet action()}
          <ButtonLink href={url} target="_blank" rel="noreferrer" variant="primary" icon="arrow-top-right-on-square"
            >Open on GitHub</ButtonLink
          >
        {/snippet}
      </EmptyState>
    {:else}
      <div class="w-full max-w-lg">
        <Alert tone="error" title={outcome.title}>
          {outcome.message}
          {#snippet actions()}
            {#if outcome.kind === "error" && outcome.retry}
              <Button size="sm" onclick={() => attempt++}>Retry</Button>
            {/if}
            <ButtonLink size="sm" href="/pull-requests">Open pull requests</ButtonLink>
          {/snippet}
        </Alert>
      </div>
    {/if}
  </div>
</div>
