import type { Attachment } from "svelte/attachments";

const ROW = '[data-row-key^="row:"]';
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
const TYPING = 'input, textarea, select, [contenteditable="true"], [role="menuitem"], [role="option"]';

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>(ROW)];
const target = (row: HTMLElement | undefined) => row?.querySelector<HTMLElement>(FOCUSABLE) ?? undefined;

function scrollParent(node: HTMLElement): HTMLElement | undefined {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }

  return undefined;
}

/** Runs once the rows near the new scroll position are in the DOM. */
const afterLayout = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run));

/**
 * Arrow keys in a list of rows (`[data-row-key="row:…"]`, as `TrackedList` renders them): ArrowUp and ArrowDown
 * move focus to the row before or after the focused one, Home and End to the first and the last. Tab order stays
 * as it is. A windowed list only holds the rows near its viewport, so Home and End scroll to the edge first.
 */
export const rowNav: Attachment<HTMLElement> = (list) => {
  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    if (!(event.target instanceof HTMLElement) || event.target.matches(TYPING)) return;
    const current = event.target.closest<HTMLElement>(ROW);

    if (!current || !list.contains(current)) return;
    const rows = rowsOf(list);
    const at = rows.indexOf(current);

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const next = target(rows[at + (event.key === "ArrowDown" ? 1 : -1)]);

      if (!next) return;
      event.preventDefault();
      next.focus();
    } else if (event.key === "Home" || event.key === "End") {
      const first = event.key === "Home";
      const scroller = scrollParent(list);

      event.preventDefault();
      scroller?.scrollTo({ top: first ? 0 : scroller.scrollHeight });
      afterLayout(() => target(first ? rowsOf(list)[0] : rowsOf(list).at(-1))?.focus());
    }
  }

  list.addEventListener("keydown", onkeydown);

  return () => list.removeEventListener("keydown", onkeydown);
};

/**
 * Brings a row into view: scrolls to about where it sits (`offset` from the list's top) so a windowed list renders
 * it, then to the row itself. Returns whether the list has a scroller to move.
 */
export function revealRow(list: HTMLElement, key: string, offset: number): boolean {
  const scroller = scrollParent(list);

  if (!scroller) return false;
  const find = () => list.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`);
  const top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

  if (!find()) scroller.scrollTo({ top: Math.max(0, top + offset - scroller.clientHeight / 2) });
  afterLayout(() => find()?.scrollIntoView({ block: "nearest" }));

  return true;
}
