<script lang="ts" module>
  import type { Attachment } from "svelte/attachments";
  import { MediaQuery } from "svelte/reactivity";

  // Phones show `sheet` popovers as bottom sheets. One query for all of them: a list mounts a closed popover
  // per row (its menu, its preview card).
  const narrowScreen = new MediaQuery("(max-width: 39.999rem)");

  /** Attributes the `trigger` snippet spreads on its button (`{...props}`). */
  export interface PopoverTriggerProps {
    readonly "aria-haspopup": "dialog" | "menu";
    readonly "aria-expanded": boolean;
    readonly "aria-controls": string;
    readonly onclick: (event: MouseEvent) => void;
    readonly onkeydown?: ((event: KeyboardEvent) => void) | undefined;
    readonly [key: symbol]: Attachment<HTMLElement>;
  }

  /**
   * Only the anchoring of the trigger props, for an element the popover is placed at but that does not
   * open it on click (a link whose menu opens on right click or long press): `<a {...anchorOnly(props)}>`.
   */
  export function anchorOnly(props: PopoverTriggerProps): Record<symbol, Attachment<HTMLElement>> {
    return Object.fromEntries(Object.getOwnPropertySymbols(props).map((key) => [key, props[key]]));
  }
</script>

<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import { createAttachmentKey } from "svelte/attachments";
  import type { ClassValue } from "svelte/elements";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import { autoPosition, focusables, positionNow, type Placement } from "./floating.ts";
  import { exitDuration } from "./motion.ts";
  import OverlayScope from "./OverlayScope.svelte";
  import { openedByPress, popoverMorph } from "./popover-morph.ts";
  import { trackHoverPolygon } from "./safe-polygon.ts";
  import SheetHandle from "./SheetHandle.svelte";

  /**
   * Anchored, non-modal popover in the top layer (Popover API, `popover="manual"`), positioned by
   * `floating.ts` (flips and shifts to stay on screen). Escape, a click outside and focus leaving it
   * close it. On open, focus goes to the first `[data-autofocus]` inside, else the first focusable
   * element, else the panel; on close it returns to the trigger. With `sheet` it is a bottom sheet on
   * phones (with a drag handle). Opened by a press, the trigger morphs into the panel and the panel back into it
   * (popover-morph.ts); a hover opening, `morph={false}`, sheets and reduced motion keep the plain grow and fade of
   * motion.css `t-dropdown`. Content
   * renders while open and during that exit, inert, and `onclose` runs once it is gone. The panel is an overlay
   * (docs/ui-scale.md): its text steps are compact and kit controls inside take their compact size. The panel itself
   * mounts on the first opening (lists keep a closed popover per row).
   *
   *   <Popover bind:open label="Reasoning effort" placement="top-start">
   *     {#snippet trigger(props)}<button type="button" {...props}>Effort</button>{/snippet}
   *     …content…
   *   </Popover>
   *
   * Nest popovers (submenus) inside the content: a click in a child counts as inside the parent.
   */
  let {
    open = $bindable(false),
    label,
    placement = "bottom-start",
    offset = 6,
    followMotion = false,
    role = "dialog",
    anchor: anchorElement,
    sheet = false,
    maxHeight,
    scrollable = true,
    focusOnOpen = true,
    morph = true,
    passive = false,
    initialFocus,
    triggerKeydown,
    panelKeydown,
    onHoverExit,
    hoverAnchor,
    onclose,
    class: className,
    trigger,
    children,
  }: {
    open?: boolean;
    /** Accessible name of the panel. */
    label: string;
    placement?: Placement;
    offset?: number;
    /** Keep the panel attached while its anchor moves through a layout animation. */
    followMotion?: boolean;
    /** "none": the content brings its own role (a combobox's listbox). */
    role?: "dialog" | "menu" | "none";
    /** Anchor when there is no `trigger` snippet (a combobox's input). */
    anchor?: HTMLElement | undefined;
    /** Bottom sheet below `sm` (pickers with long lists). */
    sheet?: boolean;
    /** Override the anchored panel's height cap; mobile sheets retain their viewport cap. */
    maxHeight?: string | undefined;
    /** Allow the anchored panel to scroll. Otherwise its content should fit the available height. */
    scrollable?: boolean;
    focusOnOpen?: boolean;
    /** Morph the trigger into the panel when a press opens it (popover-morph.ts); false for hover-only surfaces. */
    morph?: boolean;
    /**
     * The panel only shows information (a validation message): app shortcuts keep working while it is open. Any
     * other open panel (a menu, a picker, suggestions while typing) holds the shortcuts that change the view.
     */
    passive?: boolean;
    /** Custom first focus (menus focus their first item); return false to fall back to the default. */
    initialFocus?: ((panel: HTMLElement) => boolean | void) | undefined;
    /** Extra key handling on the trigger (menus open on ArrowDown). */
    triggerKeydown?: ((event: KeyboardEvent) => void) | undefined;
    /** Key handling inside the panel, before Escape closes it (menu navigation). */
    panelKeydown?: ((event: KeyboardEvent) => void) | undefined;
    /** A mouse leaving both trigger and panel, accounting for travel between them. */
    onHoverExit?: (() => void) | undefined;
    /** Hit area when positioning the panel against a decorative marker. */
    hoverAnchor?: HTMLElement | undefined;
    /** After the panel closed (its exit transition finished). */
    onclose?: (() => void) | undefined;
    class?: ClassValue;
    trigger?: Snippet<[PopoverTriggerProps]>;
    children: Snippet;
  } = $props();

  const id = $props.id();
  let panel = $state<HTMLElement>();

  /** Opened at least once: the panel stays mounted from then on. */
  let opened = false;
  const mounted = $derived.by(() => (opened ||= open));
  let anchor = $state<HTMLElement>();
  const narrow = $derived(sheet && narrowScreen.current);
  const morphing = $derived(morph && !narrow && !motionPreferences.reduced);
  const positioning = $derived({ placement, offset, followMotion, measureNaturalHeight: !scrollable });
  const morpher = popoverMorph();

  /** The trigger the panel morphs out of and back into. */
  const morphAnchor = () => untrack(() => anchorElement ?? anchor);
  let focusInside = false;

  /** The exit transition runs: content stays (inert) until it ends. */
  let closing = $state(false);
  let closed: ReturnType<typeof setTimeout> | undefined;

  $effect(() => () => {
    clearTimeout(closed);
    morpher.cancel();
  });

  /**
   * Morph a panel that was just shown, after the flush that mounts its content and before its first frame.
   * floating.ts measures a panel only once it is shown, so place it here first: the first opening
   * would otherwise morph (and draw) from where the panel sat before its position landed.
   */
  function morphOpen(shown: HTMLElement) {
    if (!open) return;
    const target = morphAnchor();
    const options = untrack(() => positioning);

    if (target) positionNow(target, shown, options);
    morpher.open(shown, target);
  }

  const anchorKey = createAttachmentKey();

  const triggerProps = $derived<PopoverTriggerProps>({
    "aria-haspopup": role === "menu" ? "menu" : "dialog",
    "aria-expanded": open,
    "aria-controls": id,
    onclick: () => (open = !open),
    onkeydown: triggerKeydown,
    [anchorKey]: (node: HTMLElement) => {
      anchor = node;

      return () => {
        if (anchor === node) anchor = undefined;
      };
    },
  });

  // Show and focus when opened; hide and return focus to the trigger when closed.
  $effect(() => {
    if (!panel) return;

    if (!open) {
      if (panel.matches(":popover-open")) {
        // Content unmounts before this runs, so "focus was inside" is tracked by focusin/focusout.
        const hadFocus = focusInside || panel.contains(document.activeElement);
        focusInside = false;
        panel.hidePopover();

        if (hadFocus && (document.activeElement === document.body || panel.contains(document.activeElement))) {
          untrack(() => anchor ?? anchorElement)?.focus({ preventScroll: true });
        }

        const exit = exitDuration(panel);
        const hidden = panel;
        closing = true;

        // Content unmounted with `open` and comes back for the exit with `closing`: measure it after that flush.
        // The close follows how this opening went: a panel that opened without the morph fades out.
        if (hidden.hasAttribute("data-morph")) {
          void tick().then(() => {
            if (!open) morpher.close(hidden, morphAnchor(), exit);
          });
        }

        clearTimeout(closed);
        closed = setTimeout(() => {
          closing = false;
          untrack(() => onclose)?.();
        }, exit);
      }

      return;
    }

    if (untrack(() => closing)) {
      clearTimeout(closed);
      closing = false;
      untrack(() => onclose)?.();
    }

    if (!panel.matches(":popover-open")) {
      // A finished close holds the panel hidden until the next morph replaces it.
      morpher.cancel();
      // Set before showing: the attribute picks the morph or the plain fade for this opening and its close.
      const morphs = untrack(() => morphing) && openedByPress();
      panel.toggleAttribute("data-morph", morphs);
      panel.showPopover();
      const shown = panel;

      if (morphs) void tick().then(() => morphOpen(shown));
    }

    const target = panel;
    untrack(() => {
      if (!focusOnOpen) return;
      void tick().then(() => {
        if (!open || initialFocus?.(target) === true) return;
        const first = target.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(target)[0] ?? target;
        first.focus({ preventScroll: true });
      });
    });
  });

  // Follow the anchor while open (a sheet sits at the bottom instead).
  $effect(() => {
    const target = anchorElement ?? anchor;

    if (!open || !panel || narrow || !target) return;

    return autoPosition(target, panel, positioning, morpher.reposition);
  });

  $effect(() => {
    if (!open || narrow || !onHoverExit || !panel) return;
    const target = hoverAnchor ?? anchorElement ?? anchor;

    if (target) return trackHoverPolygon(target, panel, onHoverExit);
  });

  // A sheet keeps its backdrop through the click so the tap cannot activate a control underneath.
  $effect(() => {
    if (!open) return;

    let pressedBackdrop = false;

    function onBackdrop(event: MouseEvent) {
      if (!narrow || !panel || !(event.target instanceof Element)) return false;

      if (event.target === panel) return event.clientY < panel.getBoundingClientRect().top;

      if (panel.contains(event.target)) return false;

      // Popover backdrops can pass hits through to the page or the dialog hosting the sheet.
      // Let a separate top-layer dialog handle its own controls.
      const overlay = event.target.closest(":popover-open, dialog:modal");

      return !overlay || overlay.contains(panel);
    }

    const onpointerdown = (event: PointerEvent) => {
      pressedBackdrop = onBackdrop(event);

      if (pressedBackdrop) {
        event.preventDefault();
        event.stopPropagation();

        return;
      }

      const target = event.target;

      if (!panel || !(target instanceof Node)) return;

      if (anchor?.contains(target) || anchorElement?.contains(target)) return;

      if (!panel.contains(target)) open = false;
    };

    const onclick = (event: MouseEvent) => {
      if (!pressedBackdrop || !onBackdrop(event)) return;
      event.preventDefault();
      event.stopPropagation();
      open = false;
    };

    document.addEventListener("pointerdown", onpointerdown, true);
    document.addEventListener("click", onclick, true);

    // A choice can remove its own button (for example Clear filters), leaving focus on body.
    // Keep Escape working in that case as well as on the trigger.
    const lostFocusEscape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        (event.target === document.body ||
          (event.target instanceof Node && (anchor?.contains(event.target) || anchorElement?.contains(event.target))))
      ) {
        event.preventDefault();
        open = false;
      }
    };

    document.addEventListener("keydown", lostFocusEscape);

    return () => {
      document.removeEventListener("pointerdown", onpointerdown, true);
      document.removeEventListener("click", onclick, true);
      document.removeEventListener("keydown", lostFocusEscape);
    };
  });

  function onkeydown(event: KeyboardEvent) {
    const modal = event.target instanceof Element ? event.target.closest("dialog:modal") : null;

    if (modal && panel?.contains(modal)) return;
    panelKeydown?.(event);

    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      open = false;
    }
  }

  function onfocusout(event: FocusEvent) {
    const next = event.relatedTarget;

    if (next instanceof Node && panel && !panel.contains(next)) {
      focusInside = false;

      if (!anchor?.contains(next) && !anchorElement?.contains(next)) open = false;
    }
  }
</script>

<!-- No whitespace between the trigger and the panel: an inline trigger (a chip in text) would get a space after it.
     overflow-x-hidden: on touch screens the 48 px touch targets of buttons at the panel's edge reach a few
     pixels past it, which would otherwise scroll the panel sideways (a scrollbar on Android). -->
{@render trigger?.(triggerProps)}{#if mounted}
  <div
    bind:this={panel}
    {id}
    popover="manual"
    role={role === "none" ? undefined : role}
    aria-label={role === "none" ? undefined : label}
    tabindex="-1"
    data-sheet={narrow || undefined}
    data-menu-panel={role === "menu" || undefined}
    data-popover-panel={passive ? "passive" : "active"}
    inert={closing || undefined}
    style:max-height={!narrow ? maxHeight : undefined}
    {onkeydown}
    {onfocusout}
    onfocusin={() => (focusInside = true)}
    class={[
      "density-overlay t-dropdown fixed inset-auto top-(--float-y) left-(--float-x) m-0 max-h-[min(var(--float-available-height,32rem),32rem)] rounded-xl border-0 bg-surface p-0 text-ink shadow-lg ring-1 ring-divider outline-none dark:shadow-none",
      scrollable || narrow ? "scroll-py-1 overflow-x-hidden overflow-y-auto overscroll-contain" : "overflow-clip",
      "data-sheet:top-auto data-sheet:bottom-0 data-sheet:left-0 data-sheet:max-h-[min(85dvh,var(--window-safe-height))] data-sheet:w-full data-sheet:max-w-none data-sheet:rounded-b-none data-sheet:pb-[env(safe-area-inset-bottom)] data-sheet:backdrop:bg-zinc-950/40 dark:data-sheet:backdrop:bg-black/60",
      className,
    ]}
  >
    {#if narrow}
      <SheetHandle onclose={() => (open = false)} />
    {/if}
    {#if open || closing}<OverlayScope>{@render children()}</OverlayScope>{/if}
  </div>
{/if}
