import { describe, expect, test } from "bun:test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { rangesOf } from "@canopy/client-state/message-ranges";
import { MentionKind, MentionSchema, ui } from "@canopy/contracts";
import { citationPlaceholder, citationPreview, citationTokenLabel, inlineLegacyQuotes } from "@canopy/domain";
import { splitSentinels, withSentinels } from "@canopy/domain/markdown";
import {
  changeCitation,
  insertCitation,
  leadingCitations,
  segmentsOf,
  trimValue,
  type MessageValue,
} from "../../apps/mobile/src/features/composer/message-value";

describe("mobile inline citation message model", () => {
  test("two sent citations retain ranges and separate notes after protobuf decoding", () => {
    const first = { text: "sprawdzenie zgłoszenia, że w mailu nie ma odpowiedzi", comment: "to chyba coś starego" };
    const second = { text: 'napis „Keeps your streak." na karcie', comment: "a co z nim?" };
    const passages = [first, second];

    const firstMarker = citationPlaceholder(first.text);
    const text = [firstMarker, citationPlaceholder(second.text)].join(" ");

    const turn = fromBinary(
      ui.TurnSchema,
      toBinary(
        ui.TurnSchema,
        create(ui.TurnSchema, {
          messageText: text,
          quotes: passages.map((quote, index) => ({
            ...quote,
            start: index === 0 ? 0 : firstMarker.length + 1,
            end: index === 0 ? firstMarker.length : text.length,
          })),
        }),
      ),
    );

    const value = { text: turn.messageText, mentions: [], quotes: turn.quotes };
    const segments = segmentsOf(value);

    expect(segments.map((segment) => segment.quote?.text ?? segment.text)).toEqual([first.text, " ", second.text]);
    expect(turn.quotes.filter((quote) => quote.start === undefined)).toEqual([]);
    expect(segments.flatMap((segment) => (segment.quote ? [citationPreview(segment.quote).comment] : []))).toEqual(
      passages.map((quote) => quote.comment),
    );
    const marked = withSentinels(text, rangesOf(value));
    expect(splitSentinels(marked.text)).toEqual([0, " ", 1]);
    expect(marked.text).not.toContain("[“");
  });

  test("adjacent citations need no surrounding text or separators", () => {
    const quotes = [
      create(ui.QuoteSchema, { text: "A", start: 0, end: 1 }),
      create(ui.QuoteSchema, { text: "B", start: 1, end: 2 }),
    ];

    const value = { text: "ab", mentions: [], quotes: quotes.toReversed() };

    expect(segmentsOf(value).map((segment) => segment.quote?.text)).toEqual(["A", "B"]);
    expect(splitSentinels(withSentinels(value.text, rangesOf(value)).text)).toEqual([0, 1]);
  });

  test("insertion and trimming preserve UTF-16 offsets around emoji and attachment mentions", () => {
    const value: MessageValue = {
      text: "  🪴 [file.txt] end  ",
      mentions: [create(MentionSchema, { kind: MentionKind.ATTACHMENT, name: "file", start: 5, end: 15 })],
    };

    const placed = insertCitation(
      value,
      { start: 5, end: 5 },
      create(ui.QuoteSchema, { text: "First", comment: "Note" }),
    );

    const trimmed = trimValue(placed.value);
    const segments = segmentsOf(trimmed);

    expect(segments.map((segment) => segment.start)).toEqual([0, 3, 10, 11, 21]);
    expect(segments.map((segment) => segment.quote?.text ?? segment.text)).toEqual([
      "🪴 ",
      "First",
      " ",
      "[file.txt]",
      " end",
    ]);
    expect(segments.find((segment) => segment.mention)?.mention?.name).toBe("file");
    expect(placed.caret).toBe("  🪴 “First” ".length);
    expect(rangesOf(trimmed).map((range) => trimmed.text.slice(range.start, range.end))).toEqual([
      "“First”",
      "[file.txt]",
    ]);
  });

  test("removing one of two matching previews preserves the other source and the reply in a saved draft", () => {
    const draft = fromBinary(
      ui.ComposerDraftContentSchema,
      toBinary(
        ui.ComposerDraftContentSchema,
        create(ui.ComposerDraftContentSchema, {
          text: "[“OK”] [“OK”]   🪴 [file] then [“more”]",
          quotes: [
            { text: "OK", sourceItemId: "first", start: 0, end: 6 },
            { text: "OK", sourceItemId: "second", start: 7, end: 13 },
            { text: "more", start: 31, end: 39 },
          ],
          mentions: [{ kind: MentionKind.ATTACHMENT, name: "file", start: 19, end: 25 }],
        }),
      ),
    );

    const edited = changeCitation(draft, 0)?.value;

    if (!edited) throw new Error("Missing draft after removing the first quote");
    const { previews, offset } = leadingCitations(edited.text, edited.quotes);
    expect(previews.map((quote) => quote.sourceItemId)).toEqual(["second"]);
    expect(segmentsOf(edited, offset).map((part) => part.mention?.name ?? part.quote?.text ?? part.text)).toEqual([
      "  🪴 ",
      "file",
      " then ",
      "more",
    ]);
    const result = changeCitation(edited, 0)?.value;
    expect(result?.text).toBe("  🪴 [file] then [“more”]");
    expect(result?.mentions[0]?.start).toBe(5);
  });

  test("legacy blocks stay outside inline ranges until the queue editor normalizes them", () => {
    const inline = create(ui.QuoteSchema, { text: "Inline", start: 0, end: 1, comment: "Inline note" });
    const legacy = create(ui.QuoteSchema, { text: "Legacy", comment: "Legacy note" });
    const value = { text: "x", mentions: [], quotes: [legacy, inline] };

    expect(segmentsOf(value)).toEqual([{ start: 0, text: "x", quote: inline, mention: undefined }]);
    expect(rangesOf(value).map((range) => range.quote?.text)).toEqual(["Inline"]);
    const edited = { ...inlineLegacyQuotes(value), mentions: [] };
    expect(segmentsOf(edited).flatMap((segment) => (segment.quote ? [segment.quote.comment] : []))).toEqual([
      "Inline note",
      "Legacy note",
    ]);
  });

  test("long labels are bounded while the viewer keeps the entire passage and multiline note", () => {
    const quote = create(ui.QuoteSchema, {
      text: "Long passage ".repeat(1000),
      comment: "A **literal** note.\n".repeat(200),
    });

    const placed = insertCitation({ text: "", mentions: [] }, { start: 0, end: 0 }, quote);
    const segment = segmentsOf(placed.value)[0];

    if (!segment?.quote) throw new Error("Expected the inserted citation segment");

    expect(citationTokenLabel(segment.quote)).toHaveLength(33);
    expect(citationTokenLabel(segment.quote)).toEndWith("…");
    expect(citationPreview(segment.quote).text).toBe(quote.text.trim());
    expect(citationPreview(segment.quote).comment).toBe(quote.comment.trim());
    expect(segment.text).toBe("“Long passage Long passage Long p…”");
  });
});
