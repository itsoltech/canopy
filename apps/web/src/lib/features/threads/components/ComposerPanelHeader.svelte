<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import ComposerDisclosureChevron from "./ComposerDisclosureChevron.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";

  /** Shared disclosure rhythm for the stacked panels; the hit area is independent of visual height. */
  let {
    expanded,
    controls,
    onclick,
    children,
    actions,
    class: className,
  }: {
    expanded: boolean;
    controls: string;
    onclick: (wasExpanded: boolean) => void;
    children: Snippet;
    actions?: Snippet;
    class?: ClassValue;
  } = $props();

  // Focusing a summary expands the composer before click. Toggle from the pressed state,
  // so restoring an open queue/question does not immediately close it again.
  let pressedExpanded: boolean | undefined;
</script>

{#snippet trigger()}
  <button
    type="button"
    class={[
      "t-composer-panel-header relative min-h-12 w-full min-w-0 items-center gap-2 rounded-t-[inherit] px-3 py-1 text-left text-sm/5 focus-ring hover:bg-zinc-950/2.5 focus-visible:-outline-offset-2 sm:min-h-7 sm:text-[0.8125rem]/5 dark:hover:bg-white/4",
      actions ? "col-span-full row-start-1 grid grid-cols-subgrid" : "flex",
      className,
    ]}
    aria-expanded={expanded}
    aria-controls={controls}
    onpointerdown={() => {
      pressedExpanded = expanded;
    }}
    onpointercancel={() => {
      pressedExpanded = undefined;
    }}
    onclick={(event) => {
      const wasExpanded = event.detail ? (pressedExpanded ?? expanded) : expanded;
      pressedExpanded = undefined;
      onclick(wasExpanded);
    }}
  >
    {#if actions}
      <span class="flex min-w-0 items-center gap-2">{@render children()}</span>
    {:else}
      {@render children()}
    {/if}
    <span class={["ml-auto flex h-lh shrink-0 items-center", actions && "col-start-3"]}>
      <ComposerDisclosureChevron {expanded} />
    </span>
    <TouchTarget size="sm" />
  </button>
{/snippet}

{#if actions}
  <!-- The disclosure spans the row so its hover and chevron align with the other panels.
       The action buttons occupy their own track above it and have separate touch targets. -->
  <div class="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-2">
    {@render trigger()}
    <div
      class="z-1 col-start-2 row-start-1 flex items-center gap-0.5 [&_.ui-touch-target]:hidden pointer-coarse:[&_button]:min-h-10 pointer-coarse:[&_button]:min-w-10"
    >
      {@render actions()}
    </div>
  </div>
{:else}
  {@render trigger()}
{/if}
