<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Kbd from "#lib/shared/ui/Kbd.svelte";

  let {
    configure,
    notice,
    details,
    hasFavorites,
    hotkey,
    refreshing = false,
    refreshLabel = "Refresh models",
    onrefresh,
    statusOnly = false,
  }: {
    configure?: Snippet | undefined;
    notice?: string | undefined;
    details: readonly string[];
    hasFavorites: boolean;
    hotkey: string;
    refreshing?: boolean;
    refreshLabel?: string;
    onrefresh?: (() => void) | undefined;
    statusOnly?: boolean;
  } = $props();
</script>

{#snippet catalogStatus()}
  {#if notice}
    <p class="min-w-0 flex-1 text-pretty" role="status">{notice}</p>
  {:else if details.length > 0}
    <p class="flex min-w-0 flex-1 items-center gap-1.5" title={details.join("\n")}>
      <Icon name="information-circle" class="size-3.5 fill-zinc-400 dark:fill-zinc-500" />
      <span class="truncate"
        >{details.length === 1 ? `Incomplete list. ${details[0]}` : `${details.length} lists are incomplete.`}</span
      >
    </p>
  {/if}
{/snippet}

{#if statusOnly}
  {#if notice || details.length}
    <div class="shrink-0 px-3 py-1 text-xs/4 text-muted">{@render catalogStatus()}</div>
  {/if}
{:else}<div
    class="shrink-0 border-t border-zinc-950/5 text-sm/5 text-zinc-500 sm:text-xs/4 dark:border-white/8 dark:text-zinc-400"
  >
    {#if configure && (notice || details.length)}
      <div class="px-2.5 pt-1.5">{@render catalogStatus()}</div>
    {/if}
    <div class={["flex items-center gap-2 py-1 pr-1", configure ? "pl-1" : "pl-2.5"]}>
      {#if configure}
        <div class="min-w-0 flex-1">{@render configure()}</div>
      {:else if notice || details.length > 0}
        {@render catalogStatus()}
      {:else}
        <p class="min-w-0 flex-1 truncate">{hasFavorites ? "Favorites have shortcuts" : "Star models you use often"}</p>
      {/if}
      <span class="flex shrink-0 items-center gap-1.5 pointer-coarse:hidden"><Kbd {hotkey} />star</span>
      {#if onrefresh}
        <IconButton
          icon="arrow-path"
          size="sm"
          label={refreshing ? "Refreshing models…" : refreshLabel}
          disabled={refreshing}
          spin={refreshing}
          onclick={onrefresh}
        />
      {/if}
    </div>
  </div>{/if}
