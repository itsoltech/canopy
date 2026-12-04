<script lang="ts">
  import type { github } from "@canopy/contracts";
  import { formatAge, formatCount } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";

  /**
   * What the pull request would contain: counts, then the commits newest first on a line that continues
   * from the branch icon above, so the card reads as a short history of the branch.
   */
  let { compare, base }: { compare: github.PullRequestCompare; base: string } = $props();

  const FOLDED = 3;
  let unfolded = $state(false);
  const shown = $derived(unfolded ? compare.commits : compare.commits.slice(0, FOLDED));
  const hidden = $derived(compare.commits.length - shown.length);
  const unlisted = $derived(Math.max(0, compare.totalCommits - compare.commits.length));
  const plural = (n: number, word: string) => `${formatCount(n)} ${word}${n === 1 ? "" : "s"}`;
</script>

{#snippet rail(last = false)}
  <span class="relative flex w-3.5 shrink-0 justify-center self-stretch" aria-hidden="true">
    <span class={["absolute top-0 w-px bg-zinc-950/15 dark:bg-white/15", last ? "h-1/2" : "bottom-0"]}></span>
  </span>
{/snippet}

<div class="grid min-w-0">
  <div class="flex min-w-0 gap-2">
    {@render rail(compare.totalCommits === 0)}
    <p class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 py-1 text-sm/5 tabular-nums sm:text-xs/5">
      {#if compare.totalCommits === 0}
        <span class="text-zinc-500 dark:text-zinc-400">No new commits on this branch</span>
      {:else}
        <span class="font-medium">{plural(compare.totalCommits, "commit")}</span>
        <span class="text-zinc-500 dark:text-zinc-400"
          >{compare.filesTruncated
            ? `${formatCount(compare.changedFiles)}+ files`
            : plural(compare.changedFiles, "file")}</span
        >
        <span class="flex gap-1.5 font-mono">
          <span class="text-emerald-700 dark:text-emerald-400">+{formatCount(compare.additions)}</span>
          <span class="text-rose-700 dark:text-rose-400">−{formatCount(compare.deletions)}</span>
        </span>
      {/if}
      {#if compare.behindBy > 0}
        <span class="ml-auto text-amber-700 dark:text-amber-400">{formatCount(compare.behindBy)} behind {base}</span>
      {/if}
    </p>
  </div>
  {#if shown.length}
    <ol class="grid max-h-80 min-w-0 overflow-y-auto overscroll-contain" aria-label="Commits">
      {#each shown as commit, index (commit.sha)}
        {@const last = index === shown.length - 1 && !hidden}
        <li class="flex min-w-0 gap-2" transition:expand>
          <span class="relative flex w-3.5 shrink-0 items-center justify-center self-stretch" aria-hidden="true">
            <span class={["absolute top-0 w-px bg-zinc-950/15 dark:bg-white/15", last ? "h-1/2" : "bottom-0"]}></span>
            <span
              class={[
                "relative size-2 rounded-full",
                index === 0 ? "bg-brand-500 dark:bg-brand-400" : "bg-zinc-400 dark:bg-zinc-500",
              ]}
            ></span>
          </span>
          <span class="flex min-w-0 flex-1 items-baseline gap-2 py-1 text-sm/5">
            <span class="min-w-0 flex-1 truncate" title={commit.title}>{commit.title || commit.sha.slice(0, 7)}</span>
            <span class="hidden shrink-0 text-xs/5 text-zinc-500 sm:inline dark:text-zinc-400"
              >{commit.author}{#if commit.authoredAt}&ensp;{formatAge(commit.authoredAt)}{/if}</span
            >
            <span class="shrink-0 font-mono text-xs/5 text-zinc-500 select-text dark:text-zinc-400"
              >{commit.sha.slice(0, 7)}</span
            >
          </span>
        </li>
      {/each}
    </ol>
  {/if}
  {#if hidden || (unfolded && unlisted)}
    <div class="flex min-w-0 items-center gap-2">
      <span class="flex w-3.5 shrink-0 justify-center self-stretch" aria-hidden="true">
        {#if hidden}<span class="h-1/2 border-l border-dashed border-zinc-950/20 dark:border-white/20"></span>{/if}
      </span>
      {#if hidden}
        <span class="-ml-2">
          <Button size="xs" variant="ghost" onclick={() => (unfolded = true)}
            >Show {plural(hidden, "more commit")}</Button
          >
        </span>
      {:else}
        <span class="py-1 text-xs/5 text-zinc-500 dark:text-zinc-400"
          >{plural(unlisted, "older commit")} not listed</span
        >
      {/if}
    </div>
  {/if}
</div>
