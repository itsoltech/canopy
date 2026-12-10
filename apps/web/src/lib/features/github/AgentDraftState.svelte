<script lang="ts">
  import { runningAnimation } from "#lib/shared/activity.ts";
  import { formatCount } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import LiveText from "#lib/shared/ui/LiveText.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";

  /**
   * Before the title and description exist: an invitation to let the agent draft them, or, while it
   * drafts, placeholders in the shape of the two fields they will fill.
   */
  let {
    drafting,
    commits,
    disabled,
    ondraft,
    onmanual,
  }: {
    drafting: boolean;
    /** Commits on the branch, when GitHub compared it. */
    commits: number | undefined;
    disabled: boolean;
    ondraft: () => void;
    onmanual: () => void;
  } = $props();

  const source = $derived(
    commits ? `${formatCount(commits)} ${commits === 1 ? "commit" : "commits"}` : "the commits on this branch",
  );
</script>

{#if drafting}
  <div class="grid min-w-0 gap-5" role="status" aria-label="Drafting the title and description">
    <div class="grid min-w-0 gap-2">
      <div class="flex min-h-8 items-center justify-between gap-2 text-sm font-medium sm:min-h-7">
        Title<span class="min-w-0 pr-2.5 text-xs font-normal"><LiveText text="Reading {source}…" /></span>
      </div>
      <div class="flex h-10 items-center rounded-lg px-3 ring-1 ring-divider sm:h-9">
        <Skeleton class="h-3 w-1/2" />
      </div>
    </div>
    <div class="grid min-w-0 gap-2">
      <div class="flex min-h-8 items-center text-sm font-medium sm:min-h-7">Description</div>
      <div class="grid min-h-28 content-start gap-2.5 rounded-lg px-3 py-3 ring-1 ring-divider">
        <Skeleton class="h-3 w-4/5" />
        <Skeleton class="h-3 w-3/5" />
        <Skeleton class="h-3 w-2/5" />
      </div>
    </div>
  </div>
{:else}
  <div class="agent-card grid min-w-0 gap-3 rounded-xl p-4 sm:p-5" {@attach runningAnimation}>
    <div class="grid min-w-0 gap-1">
      <p class="flex items-center gap-2 text-base/6 font-semibold sm:text-sm/6">
        <Icon name="sparkles" class="shrink-0 text-violet-600 dark:text-violet-400" />Let the agent write it
      </p>
      <p class="text-base/6 text-pretty text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
        It drafts the title and description from {source}. You can edit both before creating the pull request.
      </p>
    </div>
    <div class="grid gap-2 sm:flex sm:items-center">
      <Button variant="primary" icon="sparkles" {disabled} onclick={ondraft}>Draft with agent</Button>
      <Button variant="ghost" onclick={onmanual}>Write it myself</Button>
    </div>
  </div>
{/if}

<style>
  @property --agent-card-angle {
    syntax: "<angle>";
    inherits: false;
    initial-value: 0deg;
  }
  /* A hairline border with a slow colour sweep; with reduced motion it stays a still gradient. */
  .agent-card {
    border: 1px solid transparent;
    background:
      linear-gradient(
          color-mix(in oklab, var(--color-violet-500) 4%, var(--color-surface)),
          color-mix(in oklab, var(--color-brand-500) 3%, var(--color-surface))
        )
        padding-box,
      conic-gradient(
          from var(--agent-card-angle),
          color-mix(in oklab, var(--color-brand-500) 55%, transparent),
          color-mix(in oklab, var(--color-violet-500) 70%, transparent),
          var(--color-divider) 35% 65%,
          color-mix(in oklab, var(--color-brand-500) 55%, transparent)
        )
        border-box;
  }
  :global(html[data-motion="full"]) .agent-card {
    animation: agent-card-sweep calc(var(--duration-shimmer) * 3) var(--ease-linear) infinite;
  }
  .agent-card:global([data-motion-paused="true"]) {
    animation-play-state: paused;
  }
  @keyframes agent-card-sweep {
    to {
      --agent-card-angle: 360deg;
    }
  }
</style>
