<script lang="ts" generics="Filters extends object">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import { countActive, type FilterModel } from "./filter-model.ts";
  import FilterButton from "./FilterButton.svelte";
  import FilterStrip from "./FilterStrip.svelte";

  /**
   * The controls above a tracked list, in two rows of fixed height. The first holds the search, the filter menu's
   * button with the number of filters that are on, and Refresh, whose spinner shows only for a refresh the owner
   * started. The second is the filter strip: quick chips, the other filters that are on, and `Clear filters`.
   */
  let {
    query = $bindable(""),
    label,
    filterLabel,
    model,
    filters,
    onchange,
    refreshing = false,
    onrefresh,
    menu,
    menuOpen = $bindable(false),
    class: className,
  }: {
    query?: string;
    /** The search field's name and placeholder (`Search pull requests`). */
    label: string;
    /** The filter menu's name (`Filter pull requests`). */
    filterLabel: string;
    model: FilterModel<Filters>;
    filters: Filters;
    onchange: (next: Partial<Filters>) => void;
    /** A refresh the owner started is running. */
    refreshing?: boolean;
    onrefresh?: (() => void) | undefined;
    /** The filter menu's items (`MenuCheckItem`s, `MenuSub`s). */
    menu: Snippet;
    /** The filter menu; a notice's `Filter by project` opens it. */
    menuOpen?: boolean;
    class?: ClassValue;
  } = $props();

  let filterSlot = $state<HTMLSpanElement>();
</script>

<div class={["grid min-w-0", className]}>
  <div class="flex min-w-0 items-center gap-0.5">
    <SearchField variant="inline" {label} placeholder={label} bind:value={query} class="flex-1" />
    <span bind:this={filterSlot} class="flex shrink-0">
      <DropdownMenu bind:open={menuOpen} label={filterLabel} placement="bottom-end" sheet>
        {#snippet trigger(props)}<FilterButton
            label={filterLabel}
            count={countActive(filters, model)}
            {...props}
          />{/snippet}
        {@render menu()}
      </DropdownMenu>
    </span>
    {#if onrefresh}<IconButton icon="arrow-path" label="Refresh" loading={refreshing} onclick={onrefresh} />{/if}
  </div>
  <FilterStrip {model} {filters} {onchange} onempty={() => filterSlot?.querySelector("button")?.focus()} class="pl-1" />
</div>
