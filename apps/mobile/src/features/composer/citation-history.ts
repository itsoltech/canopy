import type { ui } from "@canopy/contracts";
import { leadingCitations, type MessageValue } from "./message-value";

/** Native undo and plain-text paste can restore a marker after its range was removed. */
export class CitationHistory {
  #quotes = new Map<string, ui.Quote>();
  #snapshots = new Map<string, readonly ui.Quote[]>();

  remember(value: MessageValue): void {
    if (!value.quotes?.length) return;
    // The native editor can only copy or undo inline markers. Typing a preview's label is plain text.
    const { offset } = leadingCitations(value.text, value.quotes);
    const inline = value.quotes.filter((quote) => quote.start !== undefined && quote.start >= offset);

    if (inline.length) this.#snapshots.set(value.text, inline);

    for (const quote of inline) {
      if (quote.start !== undefined && quote.end !== undefined)
        this.#quotes.set(value.text.slice(quote.start, quote.end), quote);
    }

    while (this.#quotes.size > 60) this.#quotes.delete(this.#quotes.keys().next().value!);

    while (this.#snapshots.size > 60) this.#snapshots.delete(this.#snapshots.keys().next().value!);
  }

  restore(value: MessageValue): MessageValue {
    const snapshot = this.#snapshots.get(value.text);

    if (snapshot) {
      const { previews } = leadingCitations(value.text, value.quotes);

      return { ...value, quotes: [...previews, ...snapshot] };
    }

    const quotes = [...(value.quotes ?? [])];

    for (const [marker, quote] of this.#quotes) {
      let at = value.text.indexOf(marker);

      while (at >= 0) {
        const end = at + marker.length;

        if (
          ![...value.mentions, ...quotes].some(
            (m) => m.start !== undefined && m.end !== undefined && m.start < end && m.end > at,
          )
        )
          quotes.push({ ...quote, start: at, end });
        at = value.text.indexOf(marker, end);
      }
    }

    return { ...value, quotes: quotes.sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity)) };
  }

  clear(): void {
    this.#quotes.clear();
    this.#snapshots.clear();
  }
}
