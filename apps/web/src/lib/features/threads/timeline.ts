import type { WorkHistoryGaps } from "./work-history.ts";
import type { ui } from "@canopy/contracts";
import { matchesSpeech, voiceDelegation } from "@canopy/client-state/voice-transcript";
import { dayKey } from "@canopy/domain/format";
import { orderThreadTurns } from "@canopy/domain/history-pages";
import { isProgressPhase } from "@canopy/domain/work-fold";
import type { TimelineEntry, TimelineNotice, TurnResult } from "./thread-types.ts";

/** An item with the items nested under it (subagent work has `parent_item_id`). */
export interface ItemNode {
  readonly entry: TimelineEntry;
  readonly children: readonly ItemNode[];
  /** A standalone utterance paired with its delegated turn for display only. */
  readonly voiceTranscript?: boolean;
}

export type TimelineRow =
  /**
   * `newDay`: the turn starts a day the timeline has not shown yet (the first turn starts one too). `number`: the
   * turn's place among the shown turns (its ordinal less the withdrawn turns before it).
   */
  | {
      readonly kind: "turn-start";
      readonly key: string;
      readonly turn: ui.Turn;
      readonly newDay: boolean;
      readonly voiceDelegation: boolean;
      readonly number: number;
    }
  /** The turn's input before the provider echoes it as a user_message item. */
  | { readonly kind: "input"; readonly key: string; readonly turn: ui.Turn }
  /**
   * `inputOf`: the item is the turn's input (user_message), shown with where it came from. `steer`: a
   * message that joined the turn while it ran (a user_message whose `client_id` is a steer's id).
   */
  | {
      readonly kind: "item";
      readonly key: string;
      readonly node: ItemNode;
      readonly inputOf: ui.Turn | undefined;
      readonly steer: boolean;
    }
  | { readonly kind: "notice"; readonly key: string; readonly notice: TimelineNotice }
  /** `answer`: the text that "Copy answer" copies, or "" with no answer. */
  | {
      readonly kind: "turn-end";
      readonly key: string;
      readonly turn: ui.Turn;
      readonly result: TurnResult | undefined;
      readonly answer: string;
    };

/**
 * A user_message that joined a running turn (steer): its `client_id` is the steer's id. The turn's own
 * input carries the turn id (or none, when the provider does not know it).
 */
export function isSteerMessage(entry: TimelineEntry): boolean {
  const content = entry.item.content;

  return content.case === "userMessage" && content.value.clientId !== "" && content.value.clientId !== entry.turnId;
}

/** From the top-level virtual row down to the requested item, including nested subagent work. */
export function itemPath(entries: readonly TimelineEntry[], entry: TimelineEntry): TimelineEntry[] {
  if (!entry.item.parentItemId) return [entry];
  const byId = new Map(entries.map((e) => [e.id, e]));
  const path = [entry];
  let parent = byId.get(entry.item.parentItemId);

  while (parent && !path.includes(parent)) {
    path.push(parent);
    parent = byId.get(parent.item.parentItemId);
  }

  return path.reverse();
}

const TERMINAL = new Set(["completed", "interrupted", "failed", "cancelled"]);
export const isTerminal = (status: string) => TERMINAL.has(status);

type Element = { seq: bigint; turnId: string } & ({ node: ItemNode } | { notice: TimelineNotice } | { gap: true });

function gapBoundaries(turns: readonly ui.Turn[], gaps?: WorkHistoryGaps): Element[] {
  // Open a partial turn where its first item belongs, even before that page arrives.
  // Without a sequence, place missing headers before the loaded window.
  const boundaries: Element[] = [];

  if (gaps?.size)
    for (const turn of turns) {
      const seq = gaps.get(turn.id);

      if (seq !== undefined) boundaries.push({ turnId: turn.id, seq, gap: true });
    }

  return boundaries;
}

/** Codex sends a private request and a separate transcript, in either order. Only the latter is a prompt. */
function voiceInputs(ordered: Element[], turns: ReadonlyMap<string, ui.Turn>) {
  const voiceDelegations = new Set<string>();
  const hidden = new Set<Element>();
  const started = new Set<string>();

  for (const [index, element] of ordered.entries()) {
    if (!("node" in element) || !element.turnId) continue;
    const { turnId, node } = element;
    const first = !started.has(turnId);
    started.add(turnId);
    const request = voiceDelegation(turns.get(turnId), node.entry.item);

    if (!request) continue;
    voiceDelegations.add(turnId);
    hidden.add(element);

    // Later requests stay in sequence even when the page containing the initial request is missing.
    if (!first) continue;

    // Keep the transcript's identity for quotes and navigation. Never turn the request itself into speech.
    for (const at of [index + 1, index - 1]) {
      const speech = ordered[at];

      if (!speech || speech.turnId || !("node" in speech) || !matchesSpeech(request, speech.node.entry.item)) continue;
      const entry = { ...speech.node.entry, turnId };
      ordered[at] = { ...speech, turnId, node: { ...speech.node, entry, voiceTranscript: true } };
      break;
    }
  }

  return { elements: hidden.size ? ordered.filter((element) => !hidden.has(element)) : ordered, voiceDelegations };
}

/**
 * Orders work and notices by seq and frames each turn: a start row before its first element (marking a
 * new day) and an end row (status, usage, the last answer) after its last one. Items of other turns or between turns (background
 * work) keep their place in the sequence. Turns without any element yet keep their ordinal position
 * before the next turn with elements; waiting turns are not rows (the queue panel shows them apart), nor
 * are turns the user took out of the queue (`withdrawn`: deleted, or steered into another turn).
 * The input belongs immediately after its turn's start, even if the provider echoes it after early notices
 * or work. The gateway has already persisted the input before dispatch; echo arrival does not reorder it.
 * Steers keep their sequence position. `nodes` keeps unchanged item nodes between builds.
 */
export function buildTimeline(
  entries: readonly TimelineEntry[],
  turns: readonly ui.Turn[],
  notices: readonly TimelineNotice[],
  results: ReadonlyMap<string, TurnResult>,
  nodes?: WeakMap<TimelineEntry, ItemNode>,
  context?: { readonly lastDay: string; readonly withdrawn: readonly number[] },
  gaps?: WorkHistoryGaps,
): TimelineRow[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const childrenOf = new Map<string, TimelineEntry[]>();
  const top: TimelineEntry[] = [];

  for (const entry of entries) {
    const parent = entry.item.parentItemId;

    if (!parent || parent === entry.id || !byId.has(parent)) top.push(entry);
    else if (childrenOf.has(parent)) childrenOf.get(parent)!.push(entry);
    else childrenOf.set(parent, [entry]);
  }

  const node = (entry: TimelineEntry, seen: Set<string>): ItemNode => {
    seen.add(entry.id);
    const children = (childrenOf.get(entry.id) ?? []).filter((c) => !seen.has(c.id)).map((c) => node(c, seen));
    const previous = nodes?.get(entry);

    if (
      previous &&
      previous.children.length === children.length &&
      previous.children.every((c, i) => c === children[i])
    )
      return previous;
    const next = { entry, children };
    nodes?.set(entry, next);

    return next;
  };

  const ordered: Element[] = [
    ...gapBoundaries(turns, gaps),
    ...top.map((entry) => ({ seq: entry.firstSeq, turnId: entry.turnId, node: node(entry, new Set()) })),
    ...notices.map((notice) => ({ seq: notice.seq, turnId: notice.turnId, notice })),
  ].sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));

  const withdrawn = [...(context?.withdrawn ?? []), ...turns.filter((t) => t.withdrawn).map((t) => t.ordinal)];
  const number = (turn: ui.Turn) => turn.ordinal - withdrawn.filter((o) => o < turn.ordinal).length;
  turns = orderThreadTurns(turns.filter((t) => !t.withdrawn));
  const position = new Map(turns.map((turn, index) => [turn.id, index]));
  const turnById = new Map(turns.map((t) => [t.id, t]));
  const { elements, voiceDelegations } = voiceInputs(ordered, turnById);
  const lastIndex = new Map<string, number>();
  elements.forEach((element, index) => element.turnId && lastIndex.set(element.turnId, index));

  const inputs = new Map<string, ItemNode[]>();

  for (const element of elements) {
    if (!("node" in element) || !isTurnInput(element.node.entry)) continue;

    if (turnById.get(element.turnId)?.trigger === "advisor_review") continue;
    const list = inputs.get(element.turnId) ?? [];
    list.push(element.node);
    inputs.set(element.turnId, list);
  }

  const answers = new Map<string, string>();

  for (const element of elements) {
    const content = "node" in element ? element.node.entry.item.content : undefined;

    if (content?.case !== "agentMessage" || !content.value.text.trim()) continue;
    const progress = turnById.get(element.turnId)?.status === "completed" && isProgressPhase(content.value.phase);
    answers.set(element.turnId, progress ? "" : content.value.text);
  }

  const rows: TimelineRow[] = [];
  const opened = new Set<string>();

  const empty = turns.filter((turn) => !lastIndex.has(turn.id) && (turn.status !== "queued" || turn.dispatched));

  let lastDay = context?.lastDay ?? "";

  const open = (turn: ui.Turn) => {
    opened.add(turn.id);
    const day = dayKey(turn.startedAt ?? turn.queuedAt);
    rows.push({
      kind: "turn-start",
      key: `start:${turn.id}`,
      turn,
      newDay: day !== "" && day !== lastDay,
      voiceDelegation: voiceDelegations.has(turn.id),
      number: number(turn),
    });

    if (day) lastDay = day;

    const echoed = inputs.get(turn.id);

    if (echoed)
      for (const node of echoed)
        rows.push({ kind: "item", key: `item:${node.entry.id}`, node, inputOf: turn, steer: false });
    else if (turn.inputText || turn.messageText || turn.attachments.length || turn.quotes.length)
      rows.push({ kind: "input", key: `input:${turn.id}`, turn });
  };

  const close = (turn: ui.Turn) => {
    if (isTerminal(turn.status))
      rows.push({
        kind: "turn-end",
        key: `end:${turn.id}`,
        turn,
        result: results.get(turn.id),
        answer: answers.get(turn.id) ?? "",
      });
  };

  elements.forEach((element, index) => {
    const turn = element.turnId ? turnById.get(element.turnId) : undefined;

    if (turn && !opened.has(turn.id)) {
      for (const earlier of empty) {
        if (position.get(earlier.id)! >= position.get(turn.id)!) break;

        if (!opened.has(earlier.id)) {
          open(earlier);
          close(earlier);
        }
      }

      open(turn);
    }

    if ("node" in element && !(turn && isTurnInput(element.node.entry))) {
      const steer = isSteerMessage(element.node.entry);
      const inputOf = element.node.entry.item.content.case === "userMessage" && !steer ? turn : undefined;
      rows.push({ kind: "item", key: `item:${element.node.entry.id}`, node: element.node, inputOf, steer });
    } else if ("notice" in element) rows.push({ kind: "notice", key: `notice:${element.seq}`, notice: element.notice });

    if (turn && lastIndex.get(turn.id) === index) close(turn);
  });

  for (const turn of turns) {
    if (opened.has(turn.id) || (turn.status === "queued" && !turn.dispatched)) continue;
    open(turn);
    close(turn);
  }

  return rows;
}

const isTurnInput = (entry: TimelineEntry): boolean =>
  entry.item.content.case === "userMessage" && !isSteerMessage(entry);
