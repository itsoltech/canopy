import { languageOfPath } from "#lib/shared/ui/code/languages.ts";
import type { CodeToken, LineTokenizer } from "#lib/shared/ui/code/incremental.ts";
import { ThreadDiffLineKind as Kind, type ThreadDiffLine } from "./diff-api.ts";

const SLICE_MS = 6;
const LINE_TIME_LIMIT_MS = 12;
const MAX_LINE_CHARS = 2000;
const MAX_PAGE_TOKENS = 2048;
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export type DiffPageTokens = readonly (readonly CodeToken[] | undefined)[];

/** Reset grammar state at gaps in the source, keeping the old and new sides independent. */
export async function highlightDiffPage(
  path: string,
  lines: readonly ThreadDiffLine[],
  wanted: () => boolean,
): Promise<DiffPageTokens | undefined> {
  const language = languageOfPath(path);

  if (!language) return [];

  try {
    // Let input and rendering run between pages even with cached grammars.
    await yieldToBrowser();

    if (!wanted()) return undefined;

    const tokenize = await (
      await import("#lib/shared/ui/code/highlighter.ts")
    ).tokenizer(language, {
      timeLimitMs: LINE_TIME_LIMIT_MS,
    });

    const result: (CodeToken[] | undefined)[] = [];
    let old: ReturnType<LineTokenizer>["state"];
    let next: ReturnType<LineTokenizer>["state"];
    let remaining = MAX_PAGE_TOKENS;
    let deadline = performance.now() + SLICE_MS;

    for (const [index, { kind, text }] of lines.entries()) {
      if (!wanted()) return undefined;

      if (remaining <= 0) break;

      if (kind === Kind.HUNK) {
        old = undefined;
        next = undefined;
      } else if (kind === Kind.CONTEXT || kind === Kind.ADDITION || kind === Kind.DELETION) {
        const withinLimit = text.length <= MAX_LINE_CHARS;
        const left = kind !== Kind.ADDITION && withinLimit ? tokenize(text, old) : undefined;
        let right: ReturnType<LineTokenizer> | undefined;

        if (kind !== Kind.DELETION && withinLimit)
          right = kind === Kind.CONTEXT && old === next ? left : tokenize(text, next);

        if (kind !== Kind.ADDITION) old = left?.state;

        if (kind !== Kind.DELETION) next = right?.state;
        const runs = (right ?? left)?.tokens;

        if (runs?.some((run) => run.color) && runs.map((run) => run.content).join("") === text) {
          remaining -= runs.length;

          if (remaining >= 0) result[index] = runs;
        }
      }

      if (performance.now() >= deadline) {
        await yieldToBrowser();
        deadline = performance.now() + SLICE_MS;
      }
    }

    return result;
  } catch {
    return [];
  }
}
