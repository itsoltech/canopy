import { previewShortcuts, promptTints, shortcutEffects, type PromptEffect } from "@canopy/client-state/playful";
import { promptShortcuts } from "@canopy/domain/playful-prompts";
import { serialize, trimValue } from "#lib/features/mentions/editor.ts";
import { promptPreview, type PreviewRange } from "./prompt-preview.ts";
import "./prompt-glow.css";

const excluded = 'code, [data-element], [data-block], [contenteditable="false"]';

function promptText(node: Text) {
  return !node.parentElement?.closest(excluded);
}

type Run = { node: Text; start: number; end: number };

/** Serialization skips caret placeholders. Translate the visible offset back to the untouched DOM. */
function offset(run: Run, at: number) {
  const data = run.node.data;
  let index = at - run.start;

  if (data.length !== run.end - run.start) {
    for (let i = 0; i < index; i++) {
      if (data[i] === "\u200b") index++;
    }
  }

  return index;
}

function textRange(runs: Run[], from: number, to: number) {
  const first = runs.find(({ start, end }) => start <= from && from < end);
  const last = runs.find(({ start, end }) => start < to && to <= end);

  if (!first || !last) return;
  const range = document.createRange();
  range.setStart(first.node, offset(first, from));
  range.setEnd(last.node, offset(last, to));

  return range;
}

/** Paint ranges only. The browser continues to own the editable nodes, selection, IME and Undo. */
export function promptGlow(root: HTMLElement, reduced: boolean, burst: (kind: PromptEffect) => void) {
  const ranges = new Map<string, Range[]>();
  const previews: PreviewRange[] = [];
  let detach: (() => void) | undefined;

  function clear() {
    detach?.();
    detach = undefined;
    previews.length = 0;

    for (const [name, owned] of ranges) {
      const highlight = CSS.highlights.get(name);

      if (!highlight) continue;

      for (const range of owned) highlight.delete(range);

      if (!highlight.size) CSS.highlights.delete(name);
    }

    ranges.clear();
  }

  function paint(name: string, range: Range) {
    if (!("highlights" in CSS) || typeof Highlight === "undefined") return;
    let highlight = CSS.highlights.get(name);

    if (!highlight) {
      highlight = new Highlight();
      highlight.priority = -1;
      CSS.highlights.set(name, highlight);
    }

    highlight.add(range);
    const owned = ranges.get(name) ?? [];
    owned.push(range);
    ranges.set(name, owned);
  }

  function update() {
    clear();
    const runs: Run[] = [];

    const draft = serialize(root, (node, start, end) => {
      if (node instanceof Text && promptText(node)) runs.push({ node, start, end });
    });

    const lead = draft.text.length - draft.text.trimStart().length;
    const { text, mentions, quotes } = trimValue(draft);
    const excluded = mentions.map(({ start, end }) => ({ start, end }));

    for (const { start, end } of quotes ?? []) {
      if (start !== undefined && end !== undefined) excluded.push({ start, end });
    }

    for (const match of previewShortcuts(promptShortcuts(text, excluded))) {
      const range = textRange(runs, lead + match.start, lead + match.end);

      if (!range) continue;
      previews.push({ range, hint: match.hint, effect: shortcutEffects[match.kind] });
      paint("prompt-instruction", range);

      if (reduced) continue;

      for (const { from, to, tint } of promptTints(match, text)) {
        const part = textRange(runs, lead + from, lead + to);

        if (part) paint(`prompt-${tint}`, part);
      }
    }

    if (previews.length) detach = promptPreview(root, previews);
  }

  // Wait for the mutation observer so the burst uses the same filtered ranges as the preview.
  function input(event: Event) {
    if (!(event instanceof InputEvent) || event.isComposing || !event.inputType.startsWith("insert")) return;
    queueMicrotask(() => {
      const caret = document.getSelection();

      if (!caret?.isCollapsed) return;

      const match = previews.find(
        ({ range }) => range.endContainer === caret.focusNode && range.endOffset === caret.focusOffset,
      );

      if (match) burst(match.effect);
    });
  }

  if (!reduced) root.addEventListener("input", input);
  const observer = new MutationObserver(update);
  observer.observe(root, { subtree: true, childList: true, characterData: true });
  update();

  return () => {
    root.removeEventListener("input", input);
    observer.disconnect();
    clear();
  };
}
