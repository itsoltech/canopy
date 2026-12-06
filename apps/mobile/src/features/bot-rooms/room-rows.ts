import type { ui } from "@canopy/contracts";
import { liveWork, settledWork, type LiveWork } from "@canopy/client-state/room-activity";
import { replyTarget } from "@canopy/client-state/room-view";

/** Bubbles start after the avatar column (28 and the 8 gap), and so does everything that belongs to them. */
export const ROOM_GUTTER = 36;

/** A message, or the work still in progress on one request. */
export interface RoomEntryRow {
  id: string;
  entry: ui.BotRoomEntry;
  /** The message before it in time, also across memberships. */
  previous: ui.BotRoomEntry | undefined;
  work?: undefined;
}

export type RoomRow = RoomEntryRow | { id: string; entry?: undefined; work: LiveWork };

export interface RoomRows {
  /** Newest first, for the inverted list: work in progress sits under the last message, where its replies land. */
  latestFirst: RoomRow[];
  live: LiveWork[];
  entries: ReadonlyMap<string, ui.BotRoomEntry>;
  discussions: ReadonlyMap<string, ui.BotRoomDiscussion>;
  lastInDiscussion: ReadonlyMap<string, string>;
  lastDiscussionId: string | undefined;
}

export function roomRows(view: ui.BotRoomView): RoomRows {
  const messages = view.entries;
  const live = liveWork(view);

  const chronological: RoomRow[] = [
    ...messages.map((entry, index) => ({ id: entry.id, entry, previous: messages[index - 1] })),
    ...live.map((work) => ({ id: "work-" + work.discussion.id, work })),
  ];

  return {
    latestFirst: chronological.reverse(),
    live,
    entries: new Map(messages.map((entry) => [entry.id, entry])),
    discussions: new Map(view.discussions.map((discussion) => [discussion.id, discussion])),
    lastInDiscussion: new Map(messages.map((entry) => [entry.discussionId, entry.id])),
    lastDiscussionId: messages.at(-1)?.discussionId,
  };
}

/** The line between memberships: bots of the current one do not see what came before it. */
export function membershipLine(entry: ui.BotRoomEntry, previous: ui.BotRoomEntry | undefined, room: ui.BotRoom) {
  if (previous?.epoch === entry.epoch || (!previous && entry.epoch === room.epoch)) return "";

  return entry.epoch === room.epoch ? "Current membership" : "Previous membership · group " + entry.epoch;
}

/** What one message shows besides its text: the work that produced it and what stays open after it. */
export function entryContext(view: ui.BotRoomView, rows: RoomRows, room: ui.BotRoom, row: RoomEntryRow) {
  const entry = row.entry;
  const discussion = rows.discussions.get(entry.discussionId);
  const jobs = view.assignments.filter((job) => job.discussionId === entry.discussionId);

  const job = jobs.find((candidate) => {
    const published = rows.entries.get(candidate.entryId);

    return candidate.entryId === entry.id || (published?.kind === "correction" && published.quoteEntryId === entry.id);
  });

  const settled =
    discussion && rows.lastInDiscussion.get(discussion.id) === entry.id
      ? settledWork(room, discussion, jobs)
      : undefined;

  return {
    discussion,
    job,
    replyId: replyTarget(entry, row.previous),
    settled: settled && (settled.missed.length || settled.retry || settled.refresh) ? settled : undefined,
    findings: view.findings.filter((finding) => finding.originalEntryId === entry.id),
  };
}

/** "Ada", "Ada and Bo", "Ada, Bo, and Cy". */
export function nameList(names: readonly string[]) {
  if (names.length < 3) return names.join(" and ");

  return names.slice(0, -1).join(", ") + ", and " + names.at(-1);
}

/**
 * Which rows are new since the last commit. Replies land above the work still in progress, so the newest row is
 * not always the new one; earlier history loaded at the other end is not new at all.
 */
export class RoomArrivals {
  #through = 0n;
  #work = new Set<string>();
  #primed = false;

  commit(rows: readonly RoomRow[]) {
    for (const row of rows) {
      if (row.work) this.#work.add(row.id);
      else if (row.entry.sequence > this.#through) this.#through = row.entry.sequence;
    }

    this.#primed = true;
  }

  fresh(row: RoomRow) {
    if (!this.#primed) return false;

    return row.work ? !this.#work.has(row.id) : row.entry.sequence > this.#through;
  }
}
