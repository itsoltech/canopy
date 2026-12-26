import { promptHighlights } from "@canopy/client-state/playful";
import "./prompt-glow.css";

const excluded = 'code, [data-element], [data-block], [contenteditable="false"]';

export function promptText(node: Text) {
  return !node.parentElement?.closest(excluded);
}

/** Paint ranges only. The browser continues to own the editable nodes, selection, IME and Undo. */
export function promptGlow(root: HTMLElement) {
  if (!("highlights" in CSS) || typeof Highlight === "undefined") return;

  const ranges = new Map<string, Range[]>();

  function clear() {
    for (const [name, owned] of ranges) {
      const highlight = CSS.highlights.get(name);

      if (!highlight) continue;

      for (const range of owned) highlight.delete(range);

      if (!highlight.size) CSS.highlights.delete(name);
    }

    ranges.clear();
  }

  function paint() {
    clear();
    const highlights = promptHighlights();
    const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);

    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      if (!(node instanceof Text) || !promptText(node)) continue;

      for (const { from, to, tint } of highlights(node.data)) {
        const name = `prompt-${tint}`;
        let highlight = CSS.highlights.get(name);

        if (!highlight) {
          highlight = new Highlight();
          highlight.priority = -1;
          CSS.highlights.set(name, highlight);
        }

        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        highlight.add(range);
        const owned = ranges.get(name) ?? [];
        owned.push(range);
        ranges.set(name, owned);
      }
    }
  }

  const observer = new MutationObserver(paint);
  observer.observe(root, { subtree: true, childList: true, characterData: true });
  paint();

  return () => {
    observer.disconnect();
    clear();
  };
}
