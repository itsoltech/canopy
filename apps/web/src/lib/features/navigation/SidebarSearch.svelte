<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";

  /** The search field at the top of a view's sidebar; it filters the list below as the user types. */
  let {
    label,
    value = $bindable(""),
    class: className,
  }: { label: string; value?: string; class?: ClassValue } = $props();
</script>

<label
  class={[
    "flex min-w-0 flex-1 items-center gap-1 rounded-lg py-2 ps-(--sidebar-row-padding) text-zinc-500 has-focus-visible:outline-2 has-focus-visible:outline-brand-500 sm:py-1.5 dark:text-zinc-400",
    className,
  ]}
>
  <Icon name="magnifying-glass" class="fill-zinc-400 dark:fill-zinc-500" />
  <span class="sr-only">{label}</span>
  <input
    type="search"
    name="q"
    bind:value
    placeholder={label}
    autocomplete="off"
    class="min-w-0 flex-1 bg-transparent text-base/6 text-ellipsis text-zinc-950 placeholder:text-zinc-500 focus:outline-none sm:text-sm/6 dark:text-white dark:placeholder:text-zinc-400 [&::-webkit-search-cancel-button]:hidden"
  />
  {#if value}
    <span class="flex size-6 shrink-0 items-center justify-center">
      <button
        type="button"
        aria-label="Clear search"
        onclick={() => (value = "")}
        class="-my-1 -mr-1 grid size-6 shrink-0 place-items-center rounded-md text-zinc-400 focus-ring hover:bg-zinc-950/5 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-white/5 dark:hover:text-zinc-200"
      >
        <Icon name="x-mark" class="size-3.5" />
      </button>
    </span>
  {/if}
</label>
