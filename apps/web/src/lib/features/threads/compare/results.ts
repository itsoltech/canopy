import { timestampMs } from "@bufbuild/protobuf/wkt";
import { ItemStatus, UsageScope, type ui, type Usage } from "@canopy/contracts";
import { isProgressPhase } from "@canopy/domain/work-fold";
import { own, evidenceFor } from "./result-evidence.ts";
import { fullItem, historyPage, type Boundary } from "./result-history.ts";

export interface ResultRef {
  readonly threadId: string;
  readonly turnId: string;
  readonly itemId: string;
  readonly version: string;
  /** A seek hint for the independently paged items. Never authorizes a read. */
  readonly boundary?: Boundary;
}

export interface Preview extends ResultRef {
  readonly ordinal: number;
  readonly text: string;
  readonly model: string;
  readonly completedAt: number | undefined;
  readonly durationMs: number | undefined;
  readonly cost: { usd: number; estimated: boolean } | undefined;
}

export interface Answer extends Preview {
  readonly evidence: readonly { itemId: string; kind: "change" | "evidence"; label: string }[];
  readonly partial: boolean;
}

export interface AnswerPage {
  readonly answers: readonly Preview[];
  readonly next?: { boundary: Boundary; seen: ReadonlySet<string> };
  readonly reset: boolean;
}

function costOf(usage: Usage | undefined) {
  if (usage?.scope !== UsageScope.TURN) return;
  const reported = usage.reportedCostUsd;
  const estimate = usage.estimatedCostUsd;

  if (reported !== undefined && Number.isFinite(reported) && reported >= 0) return { usd: reported, estimated: false };

  if (estimate !== undefined && Number.isFinite(estimate) && estimate >= 0) return { usd: estimate, estimated: true };
}

type Page = NonNullable<Awaited<ReturnType<typeof historyPage>>>;

function result(page: Page, row: ui.TimelineItem, turn: ui.Turn, boundary?: Boundary): Preview | undefined {
  const item = row.item;

  if (!item?.itemId || item.status !== ItemStatus.COMPLETED || item.content.case !== "agentMessage") return;
  const { text, phase } = item.content.value;

  if (isProgressPhase(phase) || (!text.trim() && !row.contentRef)) return;
  const end = turn.completedAt && timestampMs(turn.completedAt);
  const start = turn.startedAt && timestampMs(turn.startedAt);
  const { snapshot, thread } = page;

  return {
    threadId: thread.id,
    turnId: row.turnId,
    itemId: item.itemId,
    version: `${snapshot.historyVersion}:${row.lastSeq}`,
    ...(boundary && { boundary }),
    ordinal: turn.ordinal,
    text,
    model: turn.usage?.model || turn.model,
    completedAt: end,
    durationMs: end !== undefined && start !== undefined && end >= start ? end - start : undefined,
    cost: costOf(turn.usage),
  };
}

function eligible(turn: ui.Turn | undefined): turn is ui.Turn {
  return !!turn && own(turn) && turn.status === "completed" && !turn.rewindId && !turn.withdrawn;
}

/** One result per completed turn, like the answer in its footer. Item pages can split a single turn. */
export async function answerPage(
  projectId: string,
  threadId: string,
  signal: AbortSignal,
  cursor?: AnswerPage["next"],
): Promise<AnswerPage> {
  const page = await historyPage(projectId, threadId, signal, cursor?.boundary);

  if (!page) throw new Error("Thread unavailable");
  const { snapshot, next, reset } = page;
  const seen = new Set(reset ? undefined : cursor?.seen);
  const answers: Preview[] = [];
  const turns = new Map(snapshot.turns.map((turn) => [turn.id, turn]));

  for (const row of snapshot.items.toReversed()) {
    const item = row.item;

    if (!own(row) || !item || item.parentItemId || item.content.case !== "agentMessage" || seen.has(row.turnId))
      continue;

    if (!item.content.value.text.trim() && !row.contentRef) continue;
    seen.add(row.turnId);
    const turn = turns.get(row.turnId);

    if (!eligible(turn)) continue;
    const answer = result(page, row, turn, reset ? undefined : cursor?.boundary);

    if (answer) answers.push(answer);
  }

  return { answers, reset, ...(next && { next: { boundary: next, seen } }) };
}

/** An item page can start in the middle of the selected turn. Bound extra work for very long runs. */
async function activity(start: Page, turnId: string, signal: AbortSignal) {
  const { projectId, id } = start.thread;
  let page = start;
  const evidence = evidenceFor(page.snapshot.items, turnId);

  for (let i = 0; i < 3; i++) {
    if (!page.next || !page.snapshot.historyItemsHasMore || page.snapshot.items[0]?.turnId !== turnId) break;
    const earlier = await historyPage(projectId, id, signal, page.next);

    if (!earlier || earlier.reset || earlier.thread.rewindPending) return;
    page = earlier;

    if (!page.snapshot.items.some((entry) => entry.turnId === turnId)) break;

    if (!eligible(page.snapshot.turns.find((turn) => turn.id === turnId))) return;
    evidence.unshift(...evidenceFor(page.snapshot.items, turnId));
  }

  return { evidence, partial: page.snapshot.historyItemsHasMore && page.snapshot.items[0]?.turnId === turnId };
}

/** Reload the exact item, including content beyond the retained preview. Never substitute a later answer. */
export async function readAnswer(projectId: string, ref: ResultRef, signal: AbortSignal) {
  let boundary = ref.boundary;

  // New items can push a formerly recent answer off its page. Limit automatic reads.
  for (let i = 0; i < 8; i++) {
    const page = await historyPage(projectId, ref.threadId, signal, boundary);

    if (!page || page.reset) return;
    const { snapshot, thread } = page;

    const row = snapshot.items.find(
      (entry) => own(entry) && entry.item?.itemId === ref.itemId && entry.turnId === ref.turnId,
    );

    if (row) {
      const turn = snapshot.turns.find((entry) => entry.id === row.turnId);

      if (!eligible(turn) || row.item?.parentItemId) return;
      const answer = result(page, row, turn, boundary);

      if (!answer || answer.version !== ref.version) return;
      const item = await fullItem(thread.id, row, signal);

      if (item.itemId !== ref.itemId || item.content.case !== "agentMessage" || !item.content.value.text.trim()) return;

      const links = await activity(page, row.turnId, signal);

      if (links) return { answer: { ...answer, ...links, text: item.content.value.text }, thread };

      return;
    }

    if (!page.next) return;
    boundary = page.next;
  }
}
