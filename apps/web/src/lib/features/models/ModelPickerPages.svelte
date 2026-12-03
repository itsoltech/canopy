<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let {
    browse,
    settings,
    feedback,
    showSettings = $bindable(false),
    class: className,
  }: {
    browse: Snippet<[Snippet]>;
    settings: Snippet;
    feedback?: Snippet | undefined;
    showSettings?: boolean;
    class?: ClassValue;
  } = $props();

  let pages: HTMLDivElement;

  async function show(next: boolean) {
    showSettings = next;
    await tick();

    if (showSettings === next && pages?.closest(":popover-open")) {
      pages
        .querySelector<HTMLButtonElement>(next ? "[data-back-to-models]" : "[data-configure-advisor]")
        ?.focus({ preventScroll: true });
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (!showSettings || event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    void show(false);
  }
</script>

{#snippet configure()}
  <Button icon="cog-6-tooth" variant="ghost" data-configure-advisor onclick={() => void show(true)}>
    Configure advisor
  </Button>
{/snippet}

<div class={["flex flex-col", className]}>
  <div
    bind:this={pages}
    role="presentation"
    {onkeydown}
    class="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 overflow-clip"
  >
    <div class="page models col-start-1 row-start-1 flex min-h-0 min-w-0" inert={showSettings}>
      {@render browse(configure)}
    </div>
    <section
      aria-label="Advisor settings"
      class="page settings col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col"
      inert={!showSettings}
    >
      <div class="flex shrink-0 items-center gap-1 border-b border-zinc-950/5 p-1 dark:border-white/8">
        <IconButton icon="chevron-left" label="Back to models" data-back-to-models onclick={() => void show(false)} />
        <h2 class="text-base font-medium text-ink sm:text-sm">Advisor settings</h2>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
        {@render settings()}
      </div>
    </section>
  </div>
  {@render feedback?.()}
</div>

<style>
  /* The inactive page stays mounted so returning to models keeps the selected tab, search, and scroll. */
  .page {
    transition:
      opacity var(--duration-quick) var(--ease-smooth-out),
      translate var(--duration-fast) var(--ease-smooth-out),
      filter var(--duration-quick) var(--ease-smooth-out);
  }

  .page[inert] {
    opacity: 0;
    translate: var(--page-offset);
    filter: blur(var(--blur-small));
  }

  .models {
    --page-offset: calc(-1 * var(--distance-base));
  }

  .settings {
    --page-offset: var(--distance-base);
  }

  :global(:where(html:not([data-motion="full"]))) .page {
    transition: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .page {
      transition: none;
    }
  }
</style>
