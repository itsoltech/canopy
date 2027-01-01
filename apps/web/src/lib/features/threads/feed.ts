import type { ui } from "@canopy/contracts";
import type { TimelineEntry, TimelineNotice, TurnResult } from "./thread-types.ts";
import { buildTimeline, type ItemNode, type TimelineRow } from "./timeline.ts";
import { foldTurns, type WorkSummary } from "./work-groups.ts";
import { FeedPrefix } from "./feed-prefix.ts";
import { linkedGoalWork } from "./goal-work.ts";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { workHistoryGaps, type WorkHistoryGaps } from "./work-history.ts";
import { turnNotices } from "@canopy/domain/turn-notices";
import { rewindRows, type RewindFeedRow } from "./rewind-feed.ts";

/**
 * The rows of the thread page's virtual feed, in order: a fork's inherited history (a header that folds
 * it, then per source thread an optional label and its rows, then the "Forked from" line), the thread's
 * own timeline, the working indicator and messages on their way into the running turn (steers). Queued
 * inputs are not rows: the queue panel above the composer shows and manages them (QueuePanel). An ended
 * turn's work is folded under one stable live/ended header (`work`, see work-groups.ts), in history too.
 */
export type FeedRow =
  | RewindFeedRow
  | {
      readonly kind: "history-head";
      readonly key: string;
      readonly sourceId: string;
      readonly threadIds: readonly string[];
      readonly turns: number;
      readonly open: boolean;
    }
  | { readonly kind: "history-part"; readonly key: string; readonly threadId: string }
  /** `history`: inside the folded history (`last`: its last row). `work`: under an open "Worked for …" fold. */
  | {
      readonly kind: "timeline";
      readonly key: string;
      readonly row: TimelineRow;
      readonly history: boolean;
      readonly last: boolean;
      readonly work: boolean;
      readonly group?: "body" | "end";
      /** The last row of an open fold: the conversation after it keeps its usual gap. */
      readonly end?: boolean;
      /**
       * The first row of an open tool group. Its header keeps the gap it has when closed, so the row is drawn
       * up into that gap: the one before the fold's end (`end`) or between rows of the fold (`fold`).
       */
      readonly lead?: "end" | "fold";
    }
  /** Stable fold, tool group or streaming answer slot. */
  | (Extract<import("./work-groups.ts").FoldedRow, { kind: "work" | "work-group" | "answer" | "work-gap" }> & {
      readonly history: boolean;
      readonly last: boolean;
      readonly end?: boolean;
    })
  | { readonly kind: "forked"; readonly key: string; readonly sourceId: string }
  | { readonly kind: "working"; readonly key: string }
  | { readonly kind: "steer"; readonly key: string; readonly steer: ui.Steer };

export interface FeedInput {
  readonly entries: readonly TimelineEntry[];
  readonly turns: readonly ui.Turn[];
  readonly notices: readonly TimelineNotice[];
  readonly results: ReadonlyMap<string, TurnResult>;
  readonly steers: readonly ui.Steer[];
  /** Steers not yet in the transcript (pending or accepted). */
  readonly steering: readonly ui.Steer[];
  readonly working: boolean;
  readonly threadTitle?: (id: string) => string | undefined;
  /** A fork: the thread it was forked from, and the history it inherited. */
  readonly forkSourceId?: string | undefined;
  readonly inheritedEntries: readonly TimelineEntry[];
  readonly inheritedTurns: readonly ui.Turn[];
  readonly historyOpen: boolean;
  /** Folds open (by fold id: a turn's, or its later segment's, `foldId`), live or ended. */
  readonly openWork: ReadonlySet<string>;
  readonly openGroups?: ReadonlySet<string>;
  /** Turn and item windows page independently: a turn header alone does not prove its work is empty. */
  readonly historyItemsHasMore?: boolean;
  readonly openRewinds?: ReadonlySet<string>;
}

/** Group of a row for size estimates: items by their content, other rows by kind. */
export const feedGroup = (row: FeedRow): string =>
  row.kind === "timeline"
    ? (row.row.kind === "item" ? `item:${row.row.node.entry.item.content.case ?? ""}` : row.row.kind) +
      (row.history ? ":history" : "")
    : row.kind;

/** Persist a message's identity, even when the stable answer slot later shows a different message. */
export function feedScrollKey(row: FeedRow): string {
  if (row.kind !== "answer" || row.row?.kind !== "item") return row.key;
  const id = row.row.node.entry.id;

  return row.key.replace(/answer:.+$/, () => `item:${id}`);
}

/** Paging can renumber segment slots or replace an input placeholder with its persisted item. */
export function resolveFeedScrollKey(rows: readonly FeedRow[], identity: string): string {
  const exact = rows.find((row) => feedScrollKey(row) === identity);

  if (exact) return exact.key;

  const input = rows.find(
    (row) =>
      row.kind === "timeline" &&
      row.row.kind === "item" &&
      row.row.inputOf &&
      `input:${row.row.inputOf.id}` === identity,
  );

  if (input) return input.key;
  const gap = identity.replace(/(^|:)work:/, "$1work-gap:");
  const work = identity.replace(/(^|:)work-gap:/, "$1work:");

  return rows.find((row) => row.key === gap || row.key === work)?.key ?? identity;
}

/**
 * How a row inserted mid-feed enters (VirtualFeed `inserted`): the rows of a fold that opened unfold,
 * a fold that formed when its turn ended resolves in. History rows opening with their header do not.
 */
export const feedInserted = (row: FeedRow): "unfold" | "reveal" | undefined =>
  row.kind === "work" && !row.history
    ? "reveal"
    : (row.kind === "work-group" || (row.kind === "timeline" && row.work)) && !row.history
      ? "unfold"
      : undefined;

const ESTIMATES = new Map<string, number>([
  ["history-head", 56],
  ["history-part", 36],
  ["forked", 32],
  ["working", 36],
  ["steer", 96],
  ["turn-start", 24],
  ["input", 96],
  ["notice", 44],
  ["turn-end", 40],
  ["work", 36],
  ["work-gap", 44],
  ["work-group", 44],
  ["answer", 160],
  ["item:userMessage", 96],
  ["item:agentMessage", 160],
  ["item:publishedVideo", 320],
  ["item:subagent", 44],
]);

/** First guess of a group's height (px) until one of its rows is measured. */
export const feedEstimate = (group: string): number => ESTIMATES.get(group.replace(/:history$/, "")) ?? 44;

/**
 * Builds the feed, reusing the previous row objects (and item nodes) that did not change, so a streaming
 * delta re-renders only the row it touches.
 */
export class FeedBuilder {
  constructor(readonly report?: (count: number) => void) {}
  #rows: FeedRow[] = [];
  readonly #nodes = new WeakMap<TimelineEntry, ItemNode>();
  readonly #prefix = new FeedPrefix();
  readonly #stable = new WeakMap<FeedRow, FeedRow>();

  build(input: FeedInput): FeedRow[] {
    const loadedTurns = new Set(input.turns.map((turn) => turn.id));

    const notices = turnNotices(input.notices, input.turns, input.entries).filter(
      (notice) => !notice.turnId || loadedTurns.has(notice.turnId),
    );

    input = { ...input, notices };
    const linked = linkedGoalWork(input);

    if (linked) input = { ...input, turns: linked.turns };
    const next: FeedRow[] = [];
    const open = (fold: string) => input.openWork.has(fold);
    const groupOpen = (key: string) => input.openGroups?.has(key) ?? false;
    const sourceId = input.forkSourceId;

    if (sourceId && input.inheritedTurns.length > 0) {
      const threadIds = historyThreadIds(sourceId, input.inheritedTurns, input.inheritedEntries);
      next.push({
        kind: "history-head",
        key: "history",
        sourceId,
        threadIds,
        turns: input.inheritedTurns.length,
        open: input.historyOpen,
      });

      if (input.historyOpen) {
        threadIds.forEach((threadId, p) => {
          if (threadIds.length > 1) next.push({ kind: "history-part", key: `history:${threadId}`, threadId });

          const turns = input.inheritedTurns.filter((turn) => (turn.fromThreadId || sourceId) === threadId);
          const entries = input.inheritedEntries.filter((entry) => (entry.fromThreadId || sourceId) === threadId);

          const gaps = workHistoryGaps(turns, entries, input.historyItemsHasMore ?? false);

          const folded = foldTurns(
            buildTimeline(entries, turns, [], input.results, this.#nodes, undefined, gaps),
            open,
            groupOpen,
            gaps,
            this.report,
            input.threadTitle,
          );

          folded.forEach((fold, r) => {
            const last = p === threadIds.length - 1 && r === folded.length - 1;

            if (fold.kind !== "row")
              next.push({ ...fold, key: `history:${threadId}:${fold.key}`, history: true, last });
            else
              next.push({
                kind: "timeline",
                key: `history:${threadId}:${fold.row.key}`,
                row: fold.row,
                history: true,
                last,
                work: fold.work,
                ...(fold.group && { group: fold.group }),
              });
          });
        });
      }

      next.push({ kind: "forked", key: "forked", sourceId });
    }

    // Compute the boundary before slicing the completed prefix; the live tail's first turn is not another gap.
    const gaps = workHistoryGaps(input.turns, input.entries, input.historyItemsHasMore ?? false);

    const own = input.turns.some((turn) => turn.rewindId)
      ? rewindRows(
          ownRows(input, this.#nodes, gaps, undefined, this.report),
          input.turns,
          input.openRewinds ?? new Set(),
        )
      : this.#prefix.build(input, (part, context) => ownRows(part, this.#nodes, gaps, context, this.report), gaps);

    let showWorking = input.working;

    for (const row of own) {
      if (row.kind === "work" && row.summary.live) {
        showWorking = false;

        if (row.compacting) continue;

        // Keep the goal's clock and locked desktop status, with the prompt's fold key and work.
        if (linked && row.turn === linked.work && linked.goal.startedAt) {
          next.push({
            ...row,
            turn: linked.goal,
            summary: { ...row.summary, startMs: timestampMs(linked.goal.startedAt) },
          });
          continue;
        }
      }

      next.push(row);
    }

    if (showWorking) next.push({ kind: "working", key: "working" });

    for (const steer of input.steering) next.push({ kind: "steer", key: `steer:${steer.id}`, steer });

    const marked = markFoldEnds(next);
    const previous = this.#rows;
    let byKey: Map<string, FeedRow> | undefined;

    this.#rows = marked.map((row, index) => {
      const known = this.#stable.get(row);

      if (known) return known;
      let old: FeedRow | undefined = previous[index];

      if (old?.key !== row.key) {
        byKey ??= new Map(previous.map((entry) => [entry.key, entry]));
        old = byKey.get(row.key);
      }

      const kept = old && sameRow(old, row) ? old : row;
      this.#stable.set(row, kept);

      return kept;
    });

    return this.#rows;
  }
}

function ownRows(
  input: FeedInput,
  nodes: WeakMap<TimelineEntry, ItemNode>,
  gaps: WorkHistoryGaps,
  context?: { readonly lastDay: string; readonly withdrawn: readonly number[] },
  report?: (count: number) => void,
): FeedRow[] {
  return foldTurns(
    buildTimeline(
      input.entries,
      input.turns,
      input.notices.filter((notice) => notice.notice.code !== "thread_rewound"),
      input.results,
      nodes,
      context,
      gaps,
    ),
    (fold) => input.openWork.has(fold),
    (key) => input.openGroups?.has(key) ?? false,
    gaps,
    report,
    input.threadTitle,
  ).map((fold): FeedRow =>
    fold.kind !== "row"
      ? { ...fold, history: false, last: false }
      : {
          kind: "timeline",
          key: fold.row.key,
          row: fold.row,
          history: false,
          last: false,
          work: fold.work,
          ...(fold.group && { group: fold.group }),
        },
  );
}

/** A collapsed fork needs only the source ids, including sources present solely in the item window. */
function historyThreadIds(sourceId: string, turns: readonly ui.Turn[], entries: readonly TimelineEntry[]): string[] {
  const ids = new Set<string>();

  for (const turn of turns) ids.add(turn.fromThreadId || sourceId);

  for (const entry of entries) ids.add(entry.fromThreadId || sourceId);

  return [...ids];
}

/** Same kind and values one level down, including the timeline row's fields. */
function sameRow(a: FeedRow, b: FeedRow): boolean {
  if (!shallowEqual(a, b, ["row", "threadIds", "summary", "items"])) return false;

  if (a.kind === "timeline" && b.kind === "timeline") return shallowEqual(a.row, b.row);

  if (a.kind === "answer" && b.kind === "answer")
    return a.row === undefined || b.row === undefined ? a.row === b.row : shallowEqual(a.row, b.row);

  if (a.kind === "work-group" && b.kind === "work-group")
    return a.items.length === b.items.length && a.items.every((key, i) => key === b.items[i]);

  if (a.kind === "work" && b.kind === "work") return shallowEqual(a.summary, b.summary);

  if (a.kind === "history-head" && b.kind === "history-head")
    return a.threadIds.length === b.threadIds.length && a.threadIds.every((id, i) => id === b.threadIds[i]);

  return true;
}

/** Compare own fields without allocating entries, arrays or Maps for every row on every delta. */
function shallowEqual<T extends FeedRow | TimelineRow | WorkSummary>(
  a: T,
  b: T,
  skip: readonly string[] = [],
): boolean {
  let size = 0;

  for (const key in a) {
    if (!Object.hasOwn(a, key)) continue;

    if (!Object.hasOwn(b, key) || (!skip.includes(key) && a[key] !== b[key])) return false;
    size++;
  }

  for (const key in b) if (Object.hasOwn(b, key)) size--;

  return size === 0;
}

/** A row inside an open fold (a work row or a tool group), outside the folded history. */
const inFold = (row: FeedRow): boolean =>
  !("history" in row && row.history) && ((row.kind === "timeline" && row.work) || row.kind === "work-group");

const inGroup = (row: FeedRow | undefined): boolean => row?.kind === "timeline" && row.group !== undefined;

/**
 * Marks the last row of each open fold, so only the rows inside the fold sit close together. An open tool
 * group's header is marked as if closed: it keeps one gap in both states, so toggling it never moves the
 * rows under it while they collapse. The group's first row hangs up into that gap (`lead`).
 */
function markFoldEnds(rows: FeedRow[]): FeedRow[] {
  const ends = (index: number): boolean => {
    const row = rows[index];
    const next = rows[index + 1];

    return row !== undefined && inFold(row) && (!next || !inFold(next));
  };

  let groupEnds = false;

  return rows.map((row, index) => {
    if (row.kind === "work-group" && row.open) {
      let last = index;

      while (inGroup(rows[last + 1])) last++;
      groupEnds = ends(last);

      return groupEnds ? { ...row, end: true } : row;
    }

    const end = ends(index);

    if (row.kind === "timeline" && row.group && rows[index - 1]?.kind === "work-group")
      return { ...row, lead: groupEnds ? "end" : "fold", ...(end && { end }) };

    return end ? { ...row, end: true } : row;
  });
}
