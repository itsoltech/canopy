import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import {
  room,
  members,
  idsFromJson,
  type RoomSql,
  type RoomRow,
  type MemberRow,
  type DiscussionRow,
} from "./access.ts";
import { savedSnapshot, sourceSet } from "./discussion.ts";
import { readRoomEntryMaterials } from "./room-materials.ts";
import { listRoomFinishFindings } from "./owner-finish.ts";
import { roomJobActivities } from "./activity.ts";
import { activeWorkspaceDelegations } from "./thread-delegation-store.ts";

export function roomSummary(r: RoomRow, group: readonly MemberRow[]) {
  return create(ui.BotRoomSchema, {
    id: r.id,
    name: r.name,
    epoch: r.epoch,
    archived: Boolean(r.archived),
    leadBotId: r.lead_bot_id ?? "",
    members: group.map((m) => ({ id: m.id, botId: m.bot_id, name: m.name })),
  });
}

interface EntryRow {
  id: string;
  cursor: string;
  epoch: number;
  discussion_id: string | null;
  author_bot_id: string | null;
  text: string;
  kind: string;
  quote_entry_id: string | null;
  created_at: string;
  revision: number;
  after_collection_closed: number;
}

export function roomView(sql: RoomSql, owner: string, id: string, before?: bigint, limit = 100) {
  return Effect.gen(function* () {
    const r = yield* room(sql, owner, id);
    const take = Math.min(200, Math.max(1, limit));

    const page = yield* sql<EntryRow>`SELECT e.*,cast(e.seq AS TEXT) AS cursor FROM bot_room_entries e
    WHERE e.room_id=${id} ${before === undefined || before > 9223372036854775807n ? sql`` : sql`AND e.seq<CAST(${before.toString()} AS INTEGER)`} ORDER BY e.seq DESC LIMIT ${take + 1}`;

    const entries: ui.BotRoomEntry[] = [];

    for (const e of page.slice(0, take).reverse()) {
      const materials = yield* readRoomEntryMaterials(sql, owner, id, e.epoch, e.id);
      entries.push(
        create(ui.BotRoomEntrySchema, {
          id: e.id,
          sequence: BigInt(e.cursor),
          epoch: e.epoch,
          discussionId: e.discussion_id ?? "",
          authorBotId: e.author_bot_id ?? "",
          text: e.text,
          kind: e.kind,
          quoteEntryId: e.quote_entry_id ?? "",
          createdAt: e.created_at,
          revision: e.revision,
          afterCollectionClosed: Boolean(e.after_collection_closed),
          materials,
          materialIds: materials.map((m) => m.id),
        }),
      );
    }

    const discussionIds = new Set(entries.flatMap((e) => (e.discussionId ? [e.discussionId] : [])));
    const delegations = yield* activeWorkspaceDelegations(sql, r);

    // Live replies and workspace turns belong at the end of the chat even when their request is on an older page.
    if (before === undefined && !r.archived) {
      const active = yield* sql<{ discussion_id: string }>`SELECT DISTINCT discussion_id FROM bot_room_jobs
        WHERE room_id=${id} AND epoch=${r.epoch} AND status IN ('queued','running','checking','waiting')`;

      for (const job of active) discussionIds.add(job.discussion_id);

      for (const discussionId of delegations.keys()) discussionIds.add(discussionId);
    }

    const roots = JSON.stringify([...discussionIds]);
    const discussions: ui.BotRoomDiscussion[] = [];
    const assignments: ui.BotRoomAssignment[] = [];

    const rows =
      yield* sql<DiscussionRow>`SELECT * FROM bot_room_discussions WHERE room_id=${id} AND id IN (SELECT value FROM json_each(${roots})) ORDER BY rowid`;

    for (const d of rows) {
      const snapshot = d.snapshot_revision ? yield* savedSnapshot(sql, d.id, d.snapshot_revision) : undefined;
      const latest = snapshot && (yield* sourceSet(sql, d));
      discussions.push(
        create(ui.BotRoomDiscussionSchema, {
          id: d.id,
          mode: d.mode,
          status: d.status,
          epoch: d.epoch,
          leadBotId: d.lead_bot_id ?? "",
          recipientBotIds: [...idsFromJson(d.recipient_ids)],
          deadline: new Date(d.deadline_ms).toISOString(),
          workspaceId: d.workspace_id ?? "",
          activeWorkspaceBotId: delegations.get(d.id)?.botId ?? "",
          snapshotRevision: d.snapshot_revision,
          sources: snapshot ? [...snapshot.sources] : [],
          missingBotIds: snapshot ? [...snapshot.missing] : [],
          newerMaterial: Boolean(snapshot && JSON.stringify(snapshot) !== JSON.stringify(latest)),
        }),
      );
    }

    const jobs = yield* sql<{
      id: string;
      discussion_id: string;
      bot_id: string;
      role: string;
      status: string;
      entry_id: string | null;
      detail: string;
      snapshot_revision: number;
    }>`
    SELECT id,discussion_id,bot_id,role,status,entry_id,detail,snapshot_revision FROM bot_room_jobs WHERE room_id=${id} AND discussion_id IN (SELECT value FROM json_each(${roots})) ORDER BY rowid`;

    const activities = yield* roomJobActivities(
      sql,
      owner,
      id,
      delegations,
      jobs.flatMap((j) => (j.status === "running" ? [j.id] : [])),
    );

    for (const j of jobs) {
      const frozen = j.snapshot_revision ? yield* savedSnapshot(sql, j.discussion_id, j.snapshot_revision) : undefined;
      assignments.push(
        create(ui.BotRoomAssignmentSchema, {
          id: j.id,
          discussionId: j.discussion_id,
          botId: j.bot_id,
          role: j.role,
          status: j.status,
          entryId: j.entry_id ?? "",
          detail: j.detail,
          snapshotRevision: j.snapshot_revision,
          sources: frozen ? [...frozen.sources] : [],
          missingBotIds: frozen ? [...frozen.missing] : [],
          activity: activities.get(j.id) ?? ui.BotRoomActivity.UNSPECIFIED,
        }),
      );
    }

    const ids = new Set(jobs.map((j) => j.id));

    const findings = r.archived
      ? []
      : (yield* listRoomFinishFindings(sql, owner, id)).filter((f) => ids.has(f.sourceId));

    const view = create(ui.BotRoomViewSchema, {
      room: roomSummary(r, yield* members(sql, r)),
      entries,
      assignments,
      discussions,
      findings,
    });

    if (page.length > take && entries[0]) view.nextBeforeSequence = entries[0].sequence;

    return view;
  });
}
