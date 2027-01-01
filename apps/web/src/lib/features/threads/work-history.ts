import type { ui } from "@canopy/contracts";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { FeedRow } from "./feed.ts";
import type { TimelineEntry } from "./thread-types.ts";
import type { FoldedRow } from "./work-groups.ts";
import { isTerminal, type TimelineRow } from "./timeline.ts";

/** First missing item per partial turn. Older snapshots may only identify the boundary turn. */
export type WorkHistoryGaps = ReadonlyMap<string, bigint | undefined>;

export function workHistoryGaps(
  turns: readonly ui.Turn[],
  entries: readonly TimelineEntry[],
  hasMore: boolean,
): WorkHistoryGaps {
  const gaps = new Map<string, bigint | undefined>();

  if (!hasMore) return gaps;

  const first = entries.reduce<TimelineEntry | undefined>(
    (oldest, entry) => (!oldest || entry.firstSeq < oldest.firstSeq ? entry : oldest),
    undefined,
  );

  const frontier = turns.find((turn) => turn.id === first?.turnId);
  let present: Set<string> | undefined;

  for (const turn of turns) {
    if (turn.withdrawn || turn.status === "queued") continue;

    // Queue order need not match execution order. Late items can also belong to a much older turn.
    if (turn.firstItemSeq !== undefined) {
      if (turn.firstItemSeq > 0n && (!first || turn.firstItemSeq < first.firstSeq))
        gaps.set(turn.id, turn.firstItemSeq);
      continue;
    }

    // Older gateways and disk snapshots only have start times and queue positions.
    if (turn.id === first?.turnId) gaps.set(turn.id, undefined);
    else if (frontier ? startedBefore(turn, frontier) : isTerminal(turn.status)) {
      present ??= new Set(entries.map((entry) => entry.turnId));

      if (!present.has(turn.id)) gaps.set(turn.id, 0n);
    }
  }

  return gaps;
}

function startedBefore(turn: ui.Turn, frontier: ui.Turn) {
  if (turn.startedAt && frontier.startedAt) {
    const delta = timestampMs(turn.startedAt) - timestampMs(frontier.startedAt);

    if (delta) return delta < 0;
  }

  return turn.ordinal < frontier.ordinal;
}

/** Show only the nearest missing continuation in a run. Even one loaded input or notice breaks the run. */
export function compactGoalGaps(rows: readonly TimelineRow[], gaps: WorkHistoryGaps): readonly TimelineRow[] {
  if (gaps.size < 2) return rows;
  const result: TimelineRow[] = [];

  const placeholder = (index: number) => {
    const start = rows[index];
    const end = rows[index + 1];

    if (start?.kind !== "turn-start" || end?.kind !== "turn-end" || start.turn !== end.turn) return;
    const { turn } = start;

    if (!turn.goalId || turn.trigger !== "provider" || turn.status !== "completed" || !gaps.has(turn.id)) return;

    return start;
  };

  for (let index = 0; index < rows.length; index++) {
    const start = placeholder(index);

    if (!start) {
      result.push(rows[index]!);
      continue;
    }

    let last = start;
    let next = placeholder(index + 2);

    while (
      next &&
      !next.newDay &&
      next.turn.goalId === start.turn.goalId &&
      next.turn.rewindId === start.turn.rewindId
    ) {
      last = next;
      index += 2;
      next = placeholder(index + 2);
    }

    result.push({ ...last, newDay: start.newDay }, rows[++index]!);
  }

  return result;
}

/** Does the row range the reader reached contain any unloaded work? */
export function hasWorkHistoryGap(rows: readonly FeedRow[], start: number, end: number): boolean {
  return rows.slice(start, end).some((row) => row.kind === "work-gap");
}

/** Every source row must belong to shown input/answer content or a fold summary. Fail open on disagreement. */
export function recoverFoldRows(
  body: readonly TimelineRow[],
  folded: FoldedRow[],
  report: (count: number) => void,
): FoldedRow[] {
  const covered = folded.reduce(
    (count, row) =>
      count +
      (row.kind === "work"
        ? row.summary.size
        : row.kind === "answer"
          ? Number(Boolean(row.row))
          : row.kind === "row" && !row.work
            ? 1
            : 0),
    0,
  );

  if (covered === body.length) return folded;
  report(body.length);

  return body.map((row) => ({ kind: "row", row, work: false }));
}
