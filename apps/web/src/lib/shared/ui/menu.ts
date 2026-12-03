import { getContext, setContext } from "svelte";
import { runHoverIntent } from "#lib/shared/ui/safe-polygon.ts";

/**
 * Shared behaviour of `DropdownMenu` and its items: the menu a item belongs to (to close the whole
 * tree after a choice, and which submenu is open), and keyboard navigation over a menu panel —
 * arrows, Home/End and typeahead move a roving focus between its own items (not a submenu's).
 */
export interface MenuContext {
  /** Close every menu of the tree (after a choice). */
  readonly closeAll: () => void;
  /** Id of the open submenu at this level. */
  openSub: string | undefined;
}

const KEY = Symbol("menu");
export const provideMenu = (menu: MenuContext) => setContext(KEY, menu);

export function useMenu(): MenuContext {
  const menu = getContext<MenuContext | undefined>(KEY);

  if (!menu) throw new Error("Menu items belong inside a DropdownMenu");

  return menu;
}

/** Layout and individual focus treatment shared by menu controls. */
export const menuControlClasses =
  "group/item relative flex w-full cursor-default items-start gap-2 rounded-lg px-2 py-2 text-left text-base/6 text-zinc-800 outline-none select-none focus:text-zinc-950 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 aria-disabled:opacity-50 pointer-coarse:min-h-11 sm:py-1 sm:text-sm/5 dark:text-zinc-200 dark:focus:text-white";

/** A control that occupies the whole row also owns its highlight. */
export const menuRowClasses = `${menuControlClasses} focus:bg-zinc-950/5 aria-expanded:bg-zinc-950/5 dark:focus:bg-white/8 dark:aria-expanded:bg-white/8`;

/** Box of an icon in a menu row: one line high, so the icon centres on the first line of the label. */
export const menuGlyphClasses = "flex h-lh shrink-0 items-center";

/** Leading icon of a menu row. */
export const menuIconClasses = "text-icon-muted group-focus/item:text-icon-emphasis";

/**
 * Pointer handler of a row: hovering with a mouse moves the roving focus to it, like native menus.
 * `onhover` runs too (rows close a sibling's submenu, submenu rows open theirs).
 */
export function hoverFocus(onhover: () => void): (event: PointerEvent & { currentTarget: HTMLElement }) => void {
  return (event) => {
    if (event.pointerType !== "mouse") return;
    const row = event.currentTarget;

    runHoverIntent(event, row, () => {
      if (document.activeElement !== row) row.focus({ preventScroll: true });
      onhover();
    });
  };
}

const ITEM = "[data-menu-item]:not([aria-disabled='true'])";

/** Enabled items of `panel` itself, in order (items of nested submenus excluded). */
export function menuItems(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(ITEM)].filter((item) => item.closest("[data-menu-panel]") === panel);
}

export function focusItem(panel: HTMLElement, which: "first" | "last"): boolean {
  const items = menuItems(panel);
  const item = which === "first" ? items[0] : items.at(-1);
  item?.focus({ preventScroll: false });

  return Boolean(item);
}

/** Keyboard navigation inside one menu panel; returns a keydown handler with its own typeahead buffer. */
export function menuKeydown(): (event: KeyboardEvent) => void {
  let typed = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  return (event) => {
    const panel = event.currentTarget;

    if (!(panel instanceof HTMLElement)) return;
    const items = menuItems(panel);
    const current = items.findIndex((item) => item === document.activeElement);

    const move = (index: number) => {
      event.preventDefault();
      items[(index + items.length) % items.length]?.focus();
    };

    // Keys pressed inside a submenu are handled by the submenu's panel.
    if (!(event.target instanceof Element) || event.target.closest("[data-menu-panel]") !== panel) return;

    switch (event.key) {
      case "ArrowDown":
        return move(current + 1);
      case "ArrowUp":
        return move(current < 0 ? -1 : current - 1);
      case "Home":
        return move(0);
      case "End":
        return move(-1);
      case "Tab":
        // Leaving the menu closes it (focusout does that); keep the browser's tab order.
        return;
    }

    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      clearTimeout(timer);
      typed += event.key.toLowerCase();
      timer = setTimeout(() => (typed = ""), 500);

      if (event.key === " " && typed === " ") {
        typed = "";

        return; // Space activates the focused item.
      }

      event.preventDefault();
      // Same letter again cycles through items starting with it; otherwise match the typed prefix.
      const repeat = [...typed].every((c) => c === typed[0]);
      const prefix = repeat ? typed[0]! : typed;
      const start = repeat ? current + 1 : Math.max(current, 0);
      const ordered = [...items.slice(start), ...items.slice(0, start)];
      ordered
        .find((item) => (item.dataset.text ?? item.textContent ?? "").trim().toLowerCase().startsWith(prefix))
        ?.focus();
    }
  };
}
