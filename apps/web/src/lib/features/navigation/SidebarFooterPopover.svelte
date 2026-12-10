<script lang="ts" module>
  import type { Attachment } from "svelte/attachments";
  import type { FooterPopover } from "./footer-popovers.svelte.ts";

  /** Spread on the trigger: it anchors the panel, and its click (which opens the full page) closes it. */
  export type FooterTriggerProps = Record<symbol, Attachment<HTMLElement>> & {
    onclick: () => void;
    onpointerenter: FooterPopover["enter"];
  };
</script>

<script lang="ts">
  import { onDestroy, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Popover, { anchorOnly } from "#lib/shared/ui/Popover.svelte";
  import type { Placement } from "#lib/shared/ui/floating.ts";

  /**
   * A footer shortcut with a summary panel. The panel opens on mouse hover in a wider window; activating the
   * trigger goes to the full page, so touch and keyboard reach the same information there. The navigation rail
   * opens it to its right (`right-end`).
   */
  let {
    panel,
    label,
    class: className,
    placement = "top-start",
    panelClass = "w-[min(18rem,calc(100vw-1rem))]",
    scrollable = true,
    trigger: triggerButton,
    children,
  }: {
    panel: FooterPopover;
    label: string;
    class?: ClassValue;
    placement?: Placement;
    panelClass?: string;
    scrollable?: boolean;
    trigger: Snippet<[FooterTriggerProps]>;
    children: Snippet;
  } = $props();

  onDestroy(() => panel.close());
</script>

<div role="group" aria-label={label} class={["shrink-0", className]}>
  <Popover
    bind:open={panel.isOpen, panel.setOpen}
    {label}
    {placement}
    focusOnOpen={false}
    morph={false}
    onHoverExit={panel.close}
    {scrollable}
    class={[panelClass, panel.superseded && "sidebar-footer-popover-superseded"]}
  >
    {#snippet trigger(props)}
      {@render triggerButton({ ...anchorOnly(props), onclick: panel.close, onpointerenter: panel.enter })}
    {/snippet}
    {@render children()}
  </Popover>
</div>
