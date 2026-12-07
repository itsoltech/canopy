<script lang="ts" module>
  import type { TrackedStatus } from "./tracked-feed.svelte.ts";

  /** What the wide page says while no row is chosen; the first that applies, in this order. */
  export type ListHomeState =
    | "loading"
    | "error"
    | "connect"
    | "no-sources"
    | "blocked"
    | "no-matches"
    | "empty"
    | "choose";

  export interface ListHomeFacts {
    /** The caller does not know yet whether it lists anything (the gateway's capabilities). */
    loading?: boolean;
    status: TrackedStatus;
    rows: number;
    /** The filters changed and the gateway has not answered. */
    pending: boolean;
    /** Every source needs an account first. */
    needsAccount: boolean;
    /** Nothing to read from: no project with a repository, no connected account. */
    noSources: boolean;
    /** A filter or a search is on. */
    filtered: boolean;
    /** Sources or computers need the owner. */
    blocked: boolean;
  }

  /** An empty list is only "none" once the gateway answered for the current filters. */
  export function listHomeState(facts: ListHomeFacts): ListHomeState {
    if (facts.rows) return "choose";

    if (facts.status === "error") return "error";

    if (facts.loading || facts.pending || facts.status !== "ready") return "loading";

    if (facts.needsAccount) return "connect";

    if (facts.noSources && !facts.filtered) return "no-sources";

    if (facts.blocked) return "blocked";

    return facts.filtered ? "no-matches" : "empty";
  }

  export interface ListHomeText {
    title: string;
    description?: string;
  }

  export interface ListHomeLink extends ListHomeText {
    href: string;
    label: string;
  }

  /** The words of every state. `error` shows the gateway's reason in place of its description when it gave one. */
  export interface ListHomeCopy {
    /** `Loading pull requests…` */
    loading: string;
    error: ListHomeText;
    connect: ListHomeLink;
    noSources: ListHomeText & { href?: string; label?: string };
    blocked: ListHomeText;
    noMatches: ListHomeText;
    empty: ListHomeText;
    choose: ListHomeText;
  }
</script>

<script lang="ts">
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Delayed from "#lib/shared/ui/Delayed.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import { rise } from "#lib/shared/ui/motion.ts";
  import NoticeGroupRow from "./NoticeGroupRow.svelte";
  import type { NoticeGroup, NoticeHandlers } from "./source-groups.ts";

  /**
   * The wide page of a tracked list while no row is chosen: the sidebar lists the rows, so the page says one thing,
   * whichever applies first: it is loading, it failed, it needs an account or a source, sources need the owner,
   * nothing matches, nothing is open, or a row can be chosen. States swap in one grid cell with a fade, so the page
   * never jumps, and loading is a line of text that shows only when the read takes a moment.
   */
  let {
    icon,
    facts,
    copy,
    error = "",
    groups = [],
    handlers,
    retrying = false,
    onclear,
  }: {
    icon: IconName;
    facts: ListHomeFacts;
    copy: ListHomeCopy;
    /** The failure of the read, written for the user. */
    error?: string;
    /** What the list could not read, most urgent first; shown under the `blocked` state. */
    groups?: readonly NoticeGroup[];
    handlers: NoticeHandlers;
    /** A retry the owner started is running. */
    retrying?: boolean;
    /** Puts every filter back to its default. */
    onclear: () => void;
  } = $props();

  const state = $derived(listHomeState(facts));
  const retry = () => handlers.onretry([]);
</script>

<div class="grid min-w-0 *:col-start-1 *:row-start-1">
  {#key state}
    <div class="grid min-w-0 content-start gap-4" in:rise out:rise>
      {#if state === "loading"}
        <div class="flex min-h-40 items-center justify-center" role="status">
          <Delayed ms={300}>
            <p class="text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400" in:rise>{copy.loading}</p>
          </Delayed>
        </div>
      {:else if state === "error"}
        <EmptyState {icon} title={copy.error.title} description={error || copy.error.description}>
          {#snippet action()}<Button loading={retrying} onclick={retry}>Retry</Button>{/snippet}
        </EmptyState>
      {:else if state === "connect"}
        <EmptyState {icon} title={copy.connect.title} description={copy.connect.description}>
          {#snippet action()}
            <ButtonLink href={copy.connect.href} variant="primary">{copy.connect.label}</ButtonLink>
          {/snippet}
        </EmptyState>
      {:else if state === "no-sources"}
        {@const { href, label } = copy.noSources}
        {#if href && label}
          <EmptyState {icon} title={copy.noSources.title} description={copy.noSources.description}>
            {#snippet action()}<ButtonLink {href}>{label}</ButtonLink>{/snippet}
          </EmptyState>
        {:else}
          <EmptyState {icon} title={copy.noSources.title} description={copy.noSources.description} />
        {/if}
      {:else if state === "blocked"}
        <EmptyState {icon} title={copy.blocked.title} description={copy.blocked.description}>
          {#snippet action()}<Button loading={retrying} onclick={retry}>Retry</Button>{/snippet}
        </EmptyState>
        <ul role="list" class="mx-auto grid w-full max-w-lg min-w-0 divide-y divide-divider">
          {#each groups as group (group.key)}
            <li class="min-w-0 py-3"><NoticeGroupRow {group} {handlers} {retrying} /></li>
          {/each}
        </ul>
      {:else if state === "no-matches"}
        <EmptyState {icon} title={copy.noMatches.title} description={copy.noMatches.description}>
          {#snippet action()}<Button onclick={onclear}>Clear filters</Button>{/snippet}
        </EmptyState>
      {:else if state === "empty"}
        <EmptyState {icon} title={copy.empty.title} description={copy.empty.description} />
      {:else}
        <EmptyState {icon} title={copy.choose.title} description={copy.choose.description} />
      {/if}
    </div>
  {/key}
</div>
