<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import Crumb from "./Crumb.svelte";
  import TopBar from "./TopBar.svelte";
  import { views, type ViewId } from "./views.ts";

  /** A rail view whose own page is not built yet: its title bar and an empty state, with a way to what exists today. */
  let {
    view,
    title,
    description,
    link,
  }: { view: ViewId; title: string; description: string; link?: { label: string; href: string } } = $props();

  usePageTitle(() => [views[view].label]);
</script>

{#snippet linkAction()}
  {#if link}<ButtonLink href={link.href}>{link.label}</ButtonLink>{/if}
{/snippet}

<div class="flex h-full flex-col">
  <TopBar><Crumb>{views[view].label}</Crumb></TopBar>
  <div class="flex min-h-0 flex-1 justify-center overflow-y-auto px-4 pt-12 pb-6 sm:px-6">
    <EmptyState
      icon={views[view].icon}
      {title}
      {description}
      class="h-fit w-full max-w-lg"
      action={link ? linkAction : undefined}
    />
  </div>
</div>
