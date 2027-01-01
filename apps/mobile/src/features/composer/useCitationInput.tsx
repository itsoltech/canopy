import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import type { ui } from "@canopy/contracts";
import { TextInput } from "../../ui/TextInput";
import type { ComposerBadges } from "../threads/ComposerBox";
import { citationMarker, leadingCitations } from "./message-value";
import { QuoteEditor } from "../quotes/QuoteEditor";

/** JS-only caret placement and citation editing for the existing native text badge editor. */
export function useCitationInput(text: string, badges: ComposerBadges | undefined) {
  const { offset, previews } = leadingCitations(text, badges?.quotes);
  const prefix = useRef(offset);
  useLayoutEffect(() => {
    prefix.current = offset;
  }, [offset]);

  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [editing, setEditing] = useState<{ index: number; quote: ui.Quote }>();
  useEffect(() => {
    const focus = badges?.focusAt;

    if (!focus) return;
    focus.current = (caret) => {
      input.current?.focus();
      requestAnimationFrame(() => {
        // A newly added or removed preview changes the offset before this frame.
        const at = Math.max(0, caret - prefix.current);
        input.current?.setNativeProps({ selection: { start: at, end: at } });
      });
    };

    return () => {
      focus.current = undefined;
    };
  }, [badges?.focusAt]);

  return {
    input,
    offset,
    previews,
    withPreviews: (reply: string) => {
      // Sent messages restored for editing can end immediately after the final marker.
      const separator = reply && offset > 0 && previews.at(-1)?.end === offset ? " " : "";

      return text.slice(0, offset) + separator + reply;
    },
    compactText: () => (previews.length ? [...previews.map(citationMarker), text.slice(offset)].join(" ") : text),
    onSelect: badges
      ? ({ start, end }: { start: number; end: number }) =>
          badges.onSelect({ start: start + offset, end: end + offset })
      : undefined,
    remove: (quote: ui.Quote) => badges?.removeQuote?.(badges.quotes?.indexOf(quote) ?? -1),
    edit: (quote: ui.Quote) => setEditing({ quote, index: badges?.quotes?.indexOf(quote) ?? -1 }),
    editor: editing && (
      <QuoteEditor
        quote={editing.quote}
        editing
        onSave={(quote) => badges?.editQuote?.(editing.index, quote)}
        onRemove={() => badges?.removeQuote?.(editing.index)}
        onClose={() => setEditing(undefined)}
      />
    ),
  };
}
