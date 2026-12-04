import {
  isInvalidDiffSnapshot,
  readThreadDiff,
  ThreadDiffError,
  ThreadDiffLineKind,
  type InvalidDiffSnapshot,
  type ThreadDiffLine,
} from "./diff-api.ts";

export interface DiffLineRange {
  side: "old" | "new";
  line: number;
  endLine?: number;
}

export interface DiffCommentContext extends DiffLineRange {
  path: string;
  snapshotId: string;
  source: string;
}

interface DiffPoint {
  offset: number;
  line: number;
}

export interface DiffSelectionRange {
  path: string;
  snapshotId: string;
  side: DiffLineRange["side"];
  first: DiffPoint;
  last: DiffPoint;
}

export const MAX_DIFF_COMMENT_SOURCE = 48 * 1024;
const MAX_RANGE_ROWS = 512;
const RANGE_READ_SIZE = 128;
const incomplete = "Some selected lines could not be loaded. Try again or refresh the diff.";
const invalidRange = "The selection crosses a gap in the diff. Select lines within one block of changes.";
const oversized = "The selection is too large. Select fewer lines.";

export function selectionSpan({ first, last }: DiffSelectionRange): [DiffPoint, DiffPoint] {
  return first.offset <= last.offset ? [first, last] : [last, first];
}

export function diffLineLabel({ side, line, endLine }: DiffLineRange): string {
  const start = line.toLocaleString();
  const version = side === "old" ? "Original" : "Changed";

  return endLine ? `${version} lines ${start}–${endLine.toLocaleString()}` : `${version} line ${start}`;
}

export async function readDiffComment(
  threadId: string,
  range: DiffSelectionRange,
  cached: (path: string, offset: number) => ThreadDiffLine | undefined,
  signal: AbortSignal,
): Promise<{ context: DiffCommentContext } | { error: string } | { invalidSnapshot: InvalidDiffSnapshot }> {
  const { path, snapshotId, side } = range;
  const [start, end] = selectionSpan(range);

  if (end.offset - start.offset >= MAX_RANGE_ROWS) return { error: oversized };
  let expected = start.line;
  let source = "";

  for (let offset = start.offset; offset <= end.offset;) {
    const row = cached(path, offset);
    let rows = row ? [row] : [];

    if (!row) {
      const count = Math.min(RANGE_READ_SIZE, end.offset - offset + 1);
      const page = await readThreadDiff(threadId, snapshotId, path, offset, count, signal);

      signal.throwIfAborted();

      if (page.path !== path || page.snapshotId !== snapshotId || page.offset !== offset) return { error: incomplete };

      if (isInvalidDiffSnapshot(page.error)) return { invalidSnapshot: page.error };

      if (page.error !== ThreadDiffError.UNSPECIFIED || !page.lines.length || page.lines.length > count)
        return { error: incomplete };
      rows = page.lines;
    }

    for (const line of rows) {
      if (line.kind === ThreadDiffLineKind.HUNK) return { error: invalidRange };
      const number = side === "old" ? line.oldLine : line.newLine;

      if (!number) continue;

      if (number !== expected++) return { error: invalidRange };
      source += number === start.line ? line.text : `\n${line.text}`;

      if (source.length > MAX_DIFF_COMMENT_SOURCE) {
        if (start.line !== end.line) return { error: oversized };
        source = source.slice(0, MAX_DIFF_COMMENT_SOURCE);
      }
    }

    offset += rows.length;
  }

  if (expected !== end.line + 1) return { error: invalidRange };

  return {
    context: {
      path,
      snapshotId,
      side,
      line: start.line,
      endLine: start.line === end.line ? undefined : end.line,
      source,
    },
  };
}
