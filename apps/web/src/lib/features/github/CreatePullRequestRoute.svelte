<script lang="ts">
  import type { github } from "@canopy/contracts";
  import Button from "#lib/shared/ui/Button.svelte";
  import CreatePullRequestCommits from "./CreatePullRequestCommits.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import RefLabel from "#lib/shared/ui/RefLabel.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";

  /** Where the new pull request goes: repository and account, then the head branch into the base branch. */
  let {
    context,
    accounts = [],
    locked,
    refreshable,
    onrepository,
    onbase,
    onaccount,
    onrefresh,
    onmore,
  }: {
    context: github.PullRequestCreateContext | undefined;
    accounts?: readonly { id: string; login: string }[];
    /** Busy or waiting on an unconfirmed create: the choices stay as they are. */
    locked: boolean;
    refreshable: boolean;
    onrepository: (name: string) => void;
    onbase: (ref: string) => void;
    onaccount: (id: string) => void;
    onrefresh: () => void;
    onmore: () => void;
  } = $props();

  // A fork's branch reads as owner:branch, the way GitHub names it.
  const head = $derived(
    context && context.headRepositoryName && context.headRepositoryName !== context.repositoryName
      ? `${context.headRepositoryName.split("/")[0]}:${context.headRef}`
      : (context?.headRef ?? ""),
  );

  const bases = $derived(
    [...new Set([context?.baseRef, ...(context?.branches ?? [])])].flatMap((value) =>
      value ? [{ value, label: value }] : [],
    ),
  );
</script>

<div class="grid min-w-0 gap-1 rounded-lg bg-zinc-950/2.5 py-2 pr-2 pl-3 ring-1 ring-divider dark:bg-white/2.5">
  <div class="flex min-h-8 min-w-0 items-center gap-1.5 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
    <Icon name="github" size="sm" class="shrink-0" />
    {#if !context}
      <Skeleton class="h-4 w-40" />
    {:else if context.repositories.length > 1}
      <Select
        inline="muted"
        class="max-w-full min-w-0 [&>button]:max-w-full"
        aria-label="Base repository"
        value={context.repositoryName}
        options={context.repositories.map((value) => ({ value, label: value }))}
        disabled={locked}
        onchange={onrepository}
      />
    {:else}
      <span class="min-w-0 truncate" title={context.repositoryName}>{context.repositoryName}</span>
    {/if}
    {#if context && accounts.length > 1}
      <span class="shrink-0">as</span>
      <Select
        inline="muted"
        class="min-w-0 [&>button]:max-w-full"
        aria-label="GitHub account"
        value={context.accountId}
        options={accounts.map((a) => ({ value: a.id, label: a.login }))}
        disabled={locked}
        onchange={onaccount}
      />
    {/if}
    <span class="ml-auto shrink-0">
      <IconButton icon="arrow-path" label="Refresh branch" size="sm" disabled={!refreshable} onclick={onrefresh} />
    </span>
  </div>
  <div class="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
    <div class="flex min-w-0 flex-1 basis-48 items-center gap-2 font-mono text-sm/6">
      <Icon name="git-branch" size="sm" class="shrink-0 text-zinc-500 dark:text-zinc-400" />
      {#if !context}
        <Skeleton class="h-4 w-56" />
      {:else}
        <span
          class="flex min-w-0 shrink select-text"
          title={`${context.headRepositoryName}:${context.headRef} · ${context.headSha.slice(0, 7)}`}
        >
          <RefLabel value={head} hint={false} />
        </span>
        <span class="shrink-0 font-sans text-zinc-400 dark:text-zinc-500" aria-hidden="true">→</span><span
          class="sr-only">into</span
        >
        {#if context.accountId && context.baseRef}
          <Select
            inline
            class="max-w-[45%] min-w-0 shrink-0 [&>button]:max-w-full"
            aria-label="Base branch"
            value={context.baseRef}
            options={bases}
            disabled={locked}
            onchange={onbase}
          />
        {:else}
          <span class="shrink-0 font-sans text-zinc-500 dark:text-zinc-400">Base unavailable</span>
        {/if}
      {/if}
    </div>
    {#if context?.nextCursor}
      <span class="ml-auto">
        <Button size="sm" variant="ghost" disabled={locked} onclick={onmore}>Load more branches</Button>
      </span>
    {/if}
  </div>
  {#if context?.compare}<CreatePullRequestCommits compare={context.compare} base={context.baseRef} />{/if}
</div>
