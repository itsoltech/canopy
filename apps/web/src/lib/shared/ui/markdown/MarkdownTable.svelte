<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";

  let { children, class: className }: { children: Snippet; class?: ClassValue } = $props();
</script>

<div
  class={[
    "markdown-table min-w-0 overflow-x-auto rounded-2xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900",
    className,
  ]}
>
  <table
    class={[
      "w-full text-left text-sm leading-(--line-prose) wrap-normal tabular-nums",
      "[&_thead]:border-b [&_thead]:border-zinc-950/10 dark:[&_thead]:border-white/10",
      "[&_tr+tr]:border-t [&_tr+tr]:border-zinc-950/5 dark:[&_tr+tr]:border-white/5",
      "[&_th]:font-semibold [&_th]:text-zinc-950 dark:[&_th]:text-white",
    ]}
  >
    {@render children()}
  </table>
</div>

<style>
  table {
    --unit: var(--theme-space, var(--spacing));
    --cell-x: calc(var(--unit) * 1.5);
    --edge: calc(var(--unit) * 3);
  }

  @media (width >= 40rem) {
    table {
      --cell-x: calc(var(--unit) * 3);
      --edge: calc(var(--unit) * 4);
    }
  }

  table :global(:is(th, td)) {
    padding: calc(var(--unit) * 2) var(--cell-x);
    vertical-align: top;
  }

  table :global(th) {
    padding-block: calc(var(--unit) * 2.5);
  }

  table :global(:is(th, td):first-child) {
    padding-inline-start: var(--edge);
  }

  table :global(:is(th, td):last-child) {
    padding-inline-end: var(--edge);
  }
</style>
