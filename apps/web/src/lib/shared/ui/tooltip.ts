import type { Attachment } from "svelte/attachments";
import { autoPosition, type Placement } from "./floating.ts";
import { hotkeyKeys, isApple } from "./hotkeys.ts";

/**
 * One tooltip at a time, shown after sustained hover or immediately on keyboard focus. Leave, blur,
 * Escape or a mouse press dismiss it. Touch uses a long press, or tap for dedicated help icons.
 * It describes the element (`aria-describedby`) unless the text already is its accessible name (`aria-label`).
 *
 *   <button aria-label="Send" {@attach tooltip("Send", { hotkey: "Enter" })}>…</button>
 */
export interface TooltipOptions {
  readonly placement?: Placement;
  /** Shortcut shown after the text (`"Mod+Enter"`). */
  readonly hotkey?: string | undefined;
  /** Whether the trigger currently needs a tooltip, checked before showing it. */
  readonly when?: (node: HTMLElement) => boolean;
  /** The element expands a region that is no menu (a sidebar): `aria-expanded` does not hide the tooltip. */
  readonly region?: boolean;
  /** Dedicated help icons open on tap; picker triggers keep long press. */
  readonly touch?: "press" | "tap";
}

let closeActive: (() => void) | undefined;

// Focus shows a tooltip only when the keyboard moved it (not when a closing menu hands focus back after a click).
let keyboardLast = false;
let modalityTracked = false;

function trackModality() {
  if (modalityTracked) return;
  modalityTracked = true;
  document.addEventListener(
    "keydown",
    (event) => {
      keyboardLast = true;

      if (event.key === "Escape") closeActive?.();
    },
    true,
  );
  document.addEventListener("pointerdown", () => (keyboardLast = false), true);
}

const HOVER_DELAY_MS = 600;
let counter = 0;

export function tooltip(
  text: string | undefined,
  { placement = "top", hotkey, when, region = false, touch = "press" }: TooltipOptions = {},
): Attachment<HTMLElement> {
  return (node) => {
    if (!text) return;
    const tip = document.createElement("div");
    tip.id = `tooltip-${++counter}`;
    tip.popover = "manual";
    tip.setAttribute("role", "tooltip");
    tip.setAttribute("data-window-keep-drag", "");
    tip.className =
      "t-tt fixed inset-auto top-(--float-y) left-(--float-x) m-0 max-w-64 open:flex items-center gap-2 rounded-md border-0 bg-zinc-950 px-2 py-1 text-xs/4 wrap-anywhere text-white shadow-md pointer-events-none dark:bg-zinc-700 dark:shadow-none";
    tip.append(document.createTextNode(text));

    if (hotkey) {
      const kbd = document.createElement("kbd");
      kbd.className = "font-sans text-zinc-400 dark:text-zinc-300";
      kbd.textContent = hotkeyKeys(hotkey).join(isApple() ? "" : "+");
      tip.append(kbd);
    }

    document.body.append(tip);

    if (node.getAttribute("aria-label") !== text) node.setAttribute("aria-describedby", tip.id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopPosition: (() => void) | undefined;

    trackModality();

    const show = () => {
      clearTimeout(timer);

      // Not over its own open menu or popover.
      if (!node.isConnected || (!region && node.closest('[aria-expanded="true"]')) || when?.(node) === false) return;

      if (!tip.matches(":popover-open")) {
        closeActive?.();
        tip.showPopover();
        closeActive = hide;
      }

      stopPosition?.();
      stopPosition = autoPosition(node, tip, { placement, offset: 6 });
    };

    const hide = () => {
      clearTimeout(timer);
      stopPosition?.();
      stopPosition = undefined;

      if (closeActive === hide) closeActive = undefined;

      if (tip.matches(":popover-open")) tip.hidePopover();
    };

    const later = (ms: number, run: () => void) => {
      clearTimeout(timer);
      timer = setTimeout(run, ms);
    };

    const onpointerenter = (event: PointerEvent) => {
      if (event.pointerType === "mouse") later(HOVER_DELAY_MS, show);
    };

    const onpointerleave = (event: PointerEvent) => {
      if (event.pointerType === "mouse") hide();
    };

    // Touch fallback: long press shows the tip briefly.
    const onpointerdown = (event: PointerEvent) => {
      if (event.pointerType === "mouse") {
        hide();

        return;
      }

      if (touch === "tap") return;
      later(500, () => {
        show();
        later(1500, hide);
      });
    };

    const onpointerup = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && touch === "tap") {
        if (tip.matches(":popover-open")) hide();
        else show();

        return;
      }

      if (event.pointerType !== "mouse" && !tip.matches(":popover-open")) clearTimeout(timer);
    };

    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !node.contains(event.target)) hide();
    };

    const onfocus = () => {
      if (keyboardLast && node.matches(":focus-visible")) show();
    };

    node.addEventListener("pointerenter", onpointerenter);
    node.addEventListener("pointerleave", onpointerleave);
    node.addEventListener("pointerdown", onpointerdown);
    node.addEventListener("pointerup", onpointerup);
    node.addEventListener("pointercancel", hide);
    node.addEventListener("focus", onfocus);
    node.addEventListener("blur", hide);

    // Only a tip a tap opened closes on a press elsewhere: lists hold a tooltip per row, so the others do not
    // listen to every press in the document.
    if (touch === "tap") document.addEventListener("pointerdown", outside);

    return () => {
      hide();
      tip.remove();

      if (node.getAttribute("aria-describedby") === tip.id) node.removeAttribute("aria-describedby");
      node.removeEventListener("pointerenter", onpointerenter);
      node.removeEventListener("pointerleave", onpointerleave);
      node.removeEventListener("pointerdown", onpointerdown);
      node.removeEventListener("pointerup", onpointerup);
      node.removeEventListener("pointercancel", hide);
      node.removeEventListener("focus", onfocus);
      node.removeEventListener("blur", hide);
      document.removeEventListener("pointerdown", outside);
    };
  };
}
