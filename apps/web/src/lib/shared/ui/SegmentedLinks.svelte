<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { segmentedItem, segmentedTrack } from "./segmented.ts";

  /**
   * Pages of one view as a segmented control of links: the current page is raised and marked `aria-current="page"`.
   * Each segment is a plain link, so it opens in a new tab and Tab moves through them.
   */
  let {
    label,
    links,
    current,
    class: className,
  }: {
    label: string;
    links: readonly { href: string; label: string }[];
    /** The `href` of the page shown now. */
    current: string | undefined;
    class?: ClassValue;
  } = $props();
</script>

<nav aria-label={label} class={["flex w-fit max-w-full", segmentedTrack, className]}>
  {#each links as link (link.href)}
    <a
      href={link.href}
      aria-current={link.href === current ? "page" : undefined}
      data-active={link.href === current || undefined}
      class={[segmentedItem, "min-w-0"]}><span class="truncate">{link.label}</span></a
    >
  {/each}
</nav>
