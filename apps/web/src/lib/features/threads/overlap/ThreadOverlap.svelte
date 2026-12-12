<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { headLabel } from "@canopy/domain/git-heads";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MiddleTruncatedText from "#lib/shared/ui/MiddleTruncatedText.svelte";
  import PanelRow from "../components/PanelRow.svelte";
  import type { ThreadOverlapState } from "./thread-overlap.svelte.ts";
  import OverlapFiles from "./OverlapFiles.svelte";

  let {
    thread,
    overlap,
    onopen,
    class: className,
  }: {
    thread: ui.Thread;
    overlap: ThreadOverlapState;
    onopen: () => void;
    class?: ClassValue;
  } = $props();

  const groups = $derived.by(() => {
    const grouped = Map.groupBy(overlap.matches, ({ match }) =>
      JSON.stringify([match.sharedDirectory, match.paths, match.bothEdited, match.truncated]),
    );

    return [...grouped.values()].map((entries) => {
      const match = entries[0]!.match;
      const edited = new Set(match.bothEdited);

      return {
        peers: entries.map(({ peer }) => peer),
        shared: match.sharedDirectory,
        edits: match.paths.filter((_, index) => edited.has(index)),
        paths: match.paths.filter((_, index) => !edited.has(index)),
        truncated: match.truncated,
      };
    });
  });
</script>

{#snippet link(entry: ui.Thread, current = false)}
  {@const head = entry.worktree ?? entry.checkoutHead}
  <PanelRow
    icon="chat-bubble-left-right"
    href="/threads/{entry.id}"
    {current}
    wrap
    class="py-1 pointer-coarse:min-h-12"
  >
    <span class="line-clamp-2 [overflow-wrap:anywhere]" title={entry.title}>{entry.title || "Untitled thread"}</span>
    {#if !current && head}
      <span class="flex min-w-0 font-mono text-zinc-500 dark:text-zinc-400"
        ><MiddleTruncatedText text={headLabel(head)} /></span
      >
    {/if}
    {#snippet aside()}
      {#if current}<span class="text-zinc-500 dark:text-zinc-400">Here</span>
      {:else}<Icon name="chevron-right" size="sm" />{/if}
    {/snippet}
  </PanelRow>
{/snippet}

{#if overlap.enabled}
  <section
    class={[
      "grid min-w-0 grid-cols-1 gap-0.5 px-1.5 py-1 text-sm/5 text-zinc-600 sm:text-xs/5 dark:text-zinc-400",
      className,
    ]}
    aria-label="Thread comparison"
  >
    <div class="flex min-h-8 min-w-0 items-center gap-2 px-2">
      <div role="status" class="min-w-0 flex-1">
        {#if overlap.warning}
          <h2 class="flex items-center gap-2 text-base font-medium text-amber-800 sm:text-sm dark:text-amber-300">
            <Icon name="exclamation-triangle" tone="inherit" />{overlap.warning}
          </h2>
        {:else if overlap.note}
          <p class="text-pretty">{overlap.note}</p>
        {:else}
          Compare threads
        {/if}
      </div>
      {#if !overlap.offline}
        <IconButton
          icon="arrow-path"
          size="sm"
          label="Refresh thread comparison"
          loading={overlap.busy}
          onclick={() => void overlap.refresh()}
        />
      {/if}
    </div>
    {#if groups.length}
      {@render link(thread, true)}
      {#each groups as group (group.peers[0]!.id)}
        <div class="grid min-w-0 grid-cols-1 gap-0.5 pb-1">
          {#each group.peers as peer (peer.id)}{@render link(peer)}{/each}
          {#if group.edits.length}
            <p class="px-2 pt-1 text-pretty">
              These threads reported edits to the same files in a shared directory. Review the changes before saving.
            </p>
            <OverlapFiles paths={group.edits} {onopen} />
            {#if group.paths.length}<p class="px-2 pt-1">Other local changes</p>{/if}
          {:else if group.shared}
            <p class="px-2 pt-1 text-pretty">
              {group.paths.length
                ? "Git can’t tell who made these local changes. Coordinate edits before saving."
                : "These threads share a directory. Coordinate edits before saving."}
            </p>
          {:else}
            <p class="px-2 pt-1 text-pretty">Review changes to these files in each worktree before merging.</p>
          {/if}
          {#if group.paths.length}<OverlapFiles paths={group.paths} {onopen} />{/if}
          {#if group.truncated}<p class="px-2">More files changed. Check Git for the full list.</p>{/if}
        </div>
      {/each}
      {#if overlap.note}<p class="px-2 py-1 text-pretty">{overlap.note}</p>{/if}
    {/if}
  </section>
{/if}
