<script lang="ts">
  import "#lib/features/settings/density.css";
  import type { Snippet } from "svelte";
  import { page } from "$app/state";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import Crumb from "./Crumb.svelte";
  import TopBar from "./TopBar.svelte";

  /**
   * A view's page built from settings content (Projects, Connectors, Skills): the title bar with its breadcrumb and actions, an
   * optional row of the view's pages (`subnav`), then the content in the settings rhythm and width, scrolling on its
   * own. `title` names the view; `crumbs` replace its single crumb on pages below it.
   */
  let {
    title,
    pageTitle = [title],
    crumbs,
    actions,
    subnav,
    children,
  }: {
    title: string;
    /** Window title parts, most general first. */
    pageTitle?: readonly (string | undefined)[];
    crumbs?: Snippet;
    actions?: Snippet;
    subnav?: Snippet;
    children: Snippet;
  } = $props();

  usePageTitle(() => [...pageTitle]);

  let pane = $state<HTMLElement>();

  // The view's pages share this pane (a layout keeps it): each one starts at the top.
  $effect(() => {
    void page.url.pathname;
    pane?.scrollTo({ top: 0 });
  });
</script>

<div class="flex h-full min-h-0 flex-col">
  <TopBar {actions}>
    {#if crumbs}{@render crumbs()}{:else}<Crumb>{title}</Crumb>{/if}
  </TopBar>
  <div class="settings-density flex min-h-0 flex-1 flex-col">
    {#if subnav}
      <!-- The same gutter as the pane below keeps the row on the content's edge. -->
      <div class="shrink-0 scroll-stable overflow-hidden">
        <div class="mx-auto max-w-(--settings-content-width) px-4 py-1 sm:px-6">{@render subnav()}</div>
      </div>
    {/if}
    <div bind:this={pane} class="min-h-0 flex-1 scroll-stable overflow-y-auto">
      <div class="settings-content mx-auto grid grid-cols-1 px-4 py-4 sm:px-6 lg:py-5">
        {@render children()}
      </div>
    </div>
  </div>
</div>
