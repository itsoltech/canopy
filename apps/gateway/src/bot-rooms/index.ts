import { toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";
import {
  audience,
  DEFAULT_ROOM_FOLLOWUPS,
  discussion,
  invalid,
  jobById,
  MAX_ROOM_FOLLOWUPS,
  members,
  normalizedIds,
  requestReceipt,
  room,
  transaction,
  uuid,
  writableRoom,
} from "./access.ts";
import { addEntry, closeCollection, enqueue, maybeClose, rerunSynthesis, stopDiscussion } from "./discussion.ts";
import { shareRoomMaterials, revokeRoomMaterial } from "./room-materials.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { insertRoom, maxRoomMembers, roomSettings, rotateRoom } from "./membership.ts";
import { roomView } from "./views.ts";

export { listBotRooms } from "./list.ts";

export const independentBotGroupsAvailable = SqlClient.SqlClient.pipe(Effect.map(isSqlite));

export function getBotRoom(owner: string, req: ui.GetBotRoomRequest) {
  return transaction((sql) => roomView(sql, owner, req.roomId, req.beforeSequence, req.limit));
}

export function createBotRoom(owner: string, req: ui.CreateBotRoomRequest) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const receipt = yield* requestReceipt(
        sql,
        owner,
        "create",
        req.clientRequestId,
        toJsonString(ui.CreateBotRoomRequestSchema, req),
      );

      if (receipt.prior) return yield* roomView(sql, owner, receipt.prior.room_id);
      const id = yield* insertRoom(sql, owner, req);
      yield* receipt.save(id, id);

      return yield* roomView(sql, owner, id);
    }),
  );
}

export function updateBotRoom(owner: string, req: ui.UpdateBotRoomRequest) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const r = yield* writableRoom(sql, owner, req.roomId, req.expectedEpoch);
      const { ids, name, lead } = yield* roomSettings(sql, owner, req);
      const current = yield* members(sql, r);

      if (current.length !== ids.length || current.some((m) => !ids.includes(m.bot_id)))
        yield* rotateRoom(sql, r, ids, false);
      yield* sql`UPDATE bot_rooms SET name=${name},lead_bot_id=${lead} WHERE id=${r.id}`;

      return yield* roomView(sql, owner, r.id);
    }),
  );
}

export function postBotRoomMessage(owner: string, req: ui.PostBotRoomMessageRequest) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const receipt = yield* requestReceipt(
        sql,
        owner,
        "post",
        req.clientRequestId,
        toJsonString(ui.PostBotRoomMessageRequestSchema, req),
      );

      if (receipt.prior) {
        const { room_id: roomId, result_id: entryId } = receipt.prior;
        const view = yield* roomView(sql, owner, roomId);

        if (view.entries.some((e) => e.id === entryId)) return view;

        const [entry] = yield* sql<{
          seq: string;
        }>`SELECT cast(seq AS TEXT) AS seq FROM bot_room_entries WHERE id=${entryId} AND room_id=${roomId}`;

        return yield* roomView(sql, owner, roomId, entry ? BigInt(entry.seq) + 1n : undefined);
      }

      const r = yield* writableRoom(sql, owner, req.roomId, req.expectedEpoch);
      const group = yield* audience(sql, owner, r);
      const ids = normalizedIds(req.recipientBotIds);
      const lead = req.leadBotId?.toLowerCase() || null;
      const mode = req.mode;
      const text = req.text;
      const minutes = req.collectionMinutes ?? 15;
      const requestedFollowUps = req.maxFollowUpTurns;

      if (
        (!text.trim() && !(mode === "note" && req.materials.length)) ||
        text.length > 32000 ||
        minutes < 1 ||
        minutes > 1440
      )
        return yield* invalid("Enter a group message and choose a collection time between 1 minute and 24 hours.");

      if (
        requestedFollowUps !== undefined &&
        (mode !== "opinions"
          ? requestedFollowUps > 0
          : !Number.isInteger(requestedFollowUps) || requestedFollowUps < 0 || requestedFollowUps > MAX_ROOM_FOLLOWUPS)
      )
        return yield* invalid(`Choose between 0 and ${MAX_ROOM_FOLLOWUPS} bot follow-up turns for a group message.`);

      const maxFollowUps = mode === "opinions" && group.length > 1 ? (requestedFollowUps ?? DEFAULT_ROOM_FOLLOWUPS) : 0;

      if (
        !["note", "opinions", "synthesis", "consultation"].includes(mode) ||
        ids.length > (mode === "opinions" ? maxRoomMembers : 4) ||
        (mode === "synthesis" || mode === "consultation") !== Boolean(lead) ||
        (mode === "note" && (ids.length || req.workspaceId)) ||
        (mode !== "note" && mode !== "consultation" && !ids.length) ||
        (mode === "consultation" && lead && ids.includes(lead)) ||
        [...ids, ...(lead ? [lead] : [])].some((bot) => !group.some((m) => m.bot_id === bot))
      )
        return yield* invalid("Choose valid recipients and a lead for this response format.");

      if (
        req.workspaceId &&
        !(yield* sql`SELECT w.id FROM project_workspaces w JOIN projects p ON p.id=w.project_id
    WHERE w.id=${req.workspaceId} AND w.archived_at IS NULL AND p.owner_user_id=${owner} AND p.kind='project'
      AND NOT p.config_deleted AND p.archived_at IS NULL AND ${botThreadConnection(sql, owner)}`).length
      )
        return yield* invalid("Choose an active workspace.");

      const [quoted] = req.quoteEntryId
        ? yield* sql<{
            discussion_id: string | null;
            kind: string;
            work_id: string | null;
          }>`SELECT discussion_id,kind,work_id FROM bot_room_entries WHERE id=${req.quoteEntryId}
      AND room_id=${r.id} AND epoch=${r.epoch}`
        : [];

      if (req.quoteEntryId && !quoted) return yield* invalid("The quoted entry is outside the current group.");

      if (mode === "note" && quoted?.kind === "question_to_owner") {
        const [waiting] = yield* sql`SELECT 1 FROM bot_room_jobs j JOIN bot_room_discussions d ON d.id=j.discussion_id
       WHERE j.id=${quoted.work_id} AND j.status='running' AND d.status='collecting' AND d.deadline_ms>${Date.now()} AND NOT EXISTS
       (SELECT 1 FROM bot_room_entries a WHERE a.quote_entry_id=${req.quoteEntryId} AND a.kind='note' AND a.author_bot_id IS NULL)`;

        if (!waiting) return yield* invalid("This bot is no longer waiting for an answer.");
      }

      const id = uuid();

      if (mode !== "note")
        yield* sql`INSERT INTO bot_room_discussions(id,room_id,epoch,mode,status,lead_bot_id,recipient_ids,workspace_id,deadline_ms,max_follow_up_turns)
   VALUES(${id},${r.id},${r.epoch},${mode},'collecting',${lead},${JSON.stringify(ids)},${req.workspaceId || null},${Date.now() + minutes * 60000},${maxFollowUps})`;

      const entry = yield* addEntry(sql, r, {
        id,
        text,
        kind: mode === "note" ? "note" : "question",
        discussionId: mode !== "note" ? id : quoted?.discussion_id,
        quoteId: req.quoteEntryId,
      });

      yield* shareRoomMaterials(sql, owner, r.id, r.epoch, id, req.materials);

      if (mode !== "note") {
        const d = yield* discussion(sql, r, id);

        if (mode === "consultation" && lead) yield* enqueue(sql, r, d, lead, "lead", text, entry.seq);
        else for (const bot of ids) yield* enqueue(sql, r, d, bot, "opinion", text, entry.seq, 0, maxFollowUps);
      }

      yield* receipt.save(r.id, id);

      return yield* roomView(sql, owner, r.id);
    }),
  );
}

export function controlBotRoom(owner: string, req: ui.ControlBotRoomRequest) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const receipt = yield* requestReceipt(
        sql,
        owner,
        "control",
        req.clientRequestId,
        toJsonString(ui.ControlBotRoomRequestSchema, req),
      );

      if (receipt.prior) return yield* roomView(sql, owner, receipt.prior.room_id);
      const r = yield* room(sql, owner, req.roomId);

      if (r.epoch !== req.expectedEpoch || r.archived)
        return yield* invalid("The group is archived or its members changed.");
      const action = req.action;
      const now = Date.now();

      if (action === "reset" || action === "archive")
        yield* rotateRoom(
          sql,
          r,
          (yield* members(sql, r)).map((m) => m.bot_id),
          action === "archive",
        );
      else if (action === "revoke_material") yield* revokeRoomMaterial(sql, owner, r.id, r.epoch, req.materialId ?? "");
      else {
        const job = req.assignmentId ? yield* jobById(sql, owner, req.assignmentId) : undefined;
        const d = yield* discussion(sql, r, req.discussionId || job?.discussion_id || "");

        if (action === "stop_discussion") yield* stopDiscussion(sql, r, d.id, "Stopped by owner.");
        else if (action === "close_collection" || action === "retry_synthesis" || action === "refresh_synthesis") {
          yield* writableRoom(sql, owner, r.id, r.epoch);
          yield* audience(sql, owner, r);

          if (action === "close_collection") yield* closeCollection(sql, r, d);
          else yield* rerunSynthesis(sql, r, d, req.leadBotId, action === "refresh_synthesis");
        } else if (action === "stop_assignment" && job && job.discussion_id === d.id) {
          const changed =
            yield* sql`UPDATE bot_room_jobs SET status='cancelled',detail='Stopped by owner.' WHERE id=${job.id}
        AND status IN ('queued','running','checking') RETURNING id`;

          if (changed.length && job.role === "synthesis")
            yield* sql`UPDATE bot_room_discussions SET status='partial' WHERE id=${d.id} AND status='synthesizing'`;
          else if (changed.length) yield* maybeClose(sql, r, d.id, now);
        } else return yield* invalid("Choose a valid group action.");
      }

      yield* receipt.save(r.id, r.id);

      return yield* roomView(sql, owner, r.id);
    }),
  );
}
