<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";

  /**
   * The controls above a tracked list: its search, a filter menu (`menu`: `MenuCheckItem`s) and, with `onrefresh`, a
   * refresh button whose spinner takes the icon's place while the list reloads.
   */
  let {
    query = $bindable(""),
    label,
    filterLabel,
    filtered = false,
    refreshing = false,
    onrefresh,
    menu,
    class: className,
  }: {
    query?: string;
    /** The search field's name and placeholder. */
    label: string;
    filterLabel: string;
    /** A filter other than the default is on. */
    filtered?: boolean;
    refreshing?: boolean;
    onrefresh?: (() => void) | undefined;
    menu: Snippet;
    class?: ClassValue;
  } = $props();
</script>

<div class={["flex min-w-0 items-center gap-0.5", className]}>
  <SearchField variant="inline" {label} placeholder={label} bind:value={query} class="flex-1" />
  <DropdownMenu label={filterLabel} placement="bottom-end">
    {#snippet trigger(props)}<span class={["rounded-lg", filtered && "bg-brand-500/10"]}
        ><IconButton
          icon="funnel"
          label={filtered ? `${filterLabel} (filtered)` : filterLabel}
          tooltipText={filterLabel}
          {...props}
        /></span
      >{/snippet}
    {@render menu()}
  </DropdownMenu>
  {#if onrefresh}<IconButton icon="arrow-path" label="Refresh" loading={refreshing} onclick={onrefresh} />{/if}
</div>
