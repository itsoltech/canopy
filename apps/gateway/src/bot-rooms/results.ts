import { Effect } from "effect";
import { botConfiguration } from "../bots/store-views.ts";
import type { BotRow } from "../bots/types.ts";
import { jsonRows } from "../bots/storage.ts";
import type { Provider } from "@canopy/contracts";
import {
  jobById,
  jobScope,
  transaction,
  isDenied,
  invalid,
  type RoomSql,
  type JobRow,
  type RoomRow,
  type DiscussionRow,
} from "./access.ts";
import { addEntry, closeCollection, maybeClose, savedSnapshot } from "./discussion.ts";
import { roomMaterialReadsCurrent } from "./room-material-access.ts";
import { dispatchPendingReplies, latestReplyTriggerEntryId } from "./replies.ts";
import { roomJobVisibleEntries } from "./history.ts";

function finishState(sql: RoomSql, r: RoomRow, d: DiscussionRow, j: JobRow, ok: boolean, now: number) {
  return Effect.gen(function* () {
    if (j.role !== "synthesis") {
      yield* maybeClose(sql, r, d.id, now);

      return;
    }

    if (d.status !== "synthesizing" || j.snapshot_revision !== d.snapshot_revision) return;
    const snapshot = yield* savedSnapshot(sql, d.id, j.snapshot_revision);
    yield* sql`UPDATE bot_room_discussions SET status=${ok && !snapshot.missing.length ? "completed" : "partial"} WHERE id=${d.id}`;
  });
}

interface Outcome {
  status: "completed" | "failed" | "cancelled";
  text: string;
  hold?: boolean;
}

export function settleRoomJob(owner: string, id: string, outcome: Outcome, now = Date.now()) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const j = yield* jobById(sql, owner, id);

      if (j.status !== "running") return;
      const scope = yield* jobScope(sql, owner, j).pipe(Effect.catchIf(isDenied, () => Effect.succeed(undefined)));
      const allowed = scope && (yield* roomMaterialReadsCurrent(sql, owner, id));

      if (!scope || !allowed) {
        yield* sql`UPDATE bot_room_jobs SET status='failed',detail='Group access changed.' WHERE id=${id}`;

        if (scope) yield* finishState(sql, scope.r, scope.d, j, false, now);

        return;
      }

      const { r, d } = scope;

      if (d.status === "collecting" && now >= d.deadline_ms) {
        yield* closeCollection(sql, r, d);

        if ((yield* jobById(sql, owner, id)).status !== "running") return;
      }

      if (outcome.status !== "completed" || !outcome.text.trim() || outcome.text.length > 100_000) {
        const status = outcome.status === "cancelled" ? "cancelled" : "failed";

        const detail =
          outcome.status === "completed" ? "No report within the group text limit." : outcome.text.slice(0, 1000);

        yield* sql`UPDATE bot_room_jobs SET status=${status},detail=${detail} WHERE id=${id}`;
        yield* finishState(sql, r, d, j, false, now);

        return;
      }

      const quoteId = j.role === "reply" ? ((yield* latestReplyTriggerEntryId(sql, id)) ?? d.id) : d.id;

      const entry = yield* addEntry(sql, r, {
        discussionId: d.id,
        kind: "result",
        text: outcome.text,
        authorId: j.bot_id,
        workId: id,
        quoteId,
      });

      const hold = outcome.hold === true && (j.role === "synthesis" || now < d.deadline_ms);
      yield* sql`UPDATE bot_room_jobs SET status=${hold ? "checking" : "completed"},entry_id=${entry.id} WHERE id=${id}`;

      if (!hold) {
        yield* dispatchPendingReplies(sql, owner, r, d, j, entry, now);
        yield* finishState(sql, r, d, j, true, now);
      }
    }),
  );
}

export function completeRoomCheck(owner: string, id: string, correction?: string, now = Date.now()) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const j = yield* jobById(sql, owner, id);

      if (j.status !== "checking" || !j.entry_id) return;
      const scope = yield* jobScope(sql, owner, j).pipe(Effect.catchIf(isDenied, () => Effect.succeed(undefined)));
      const allowed = scope && (yield* roomMaterialReadsCurrent(sql, owner, id));

      if (!scope || !allowed) {
        yield* sql`UPDATE bot_room_jobs SET status='cancelled',detail='Group access changed.' WHERE id=${id}`;

        if (scope) yield* finishState(sql, scope.r, scope.d, j, false, now);

        return;
      }

      const { r, d } = scope;

      if (d.status === "collecting" && now >= d.deadline_ms) yield* closeCollection(sql, r, d);
      let entry = j.entry_id;
      let entrySeq = "";

      if (correction?.trim() && (j.role === "synthesis" || now < d.deadline_ms)) {
        if (correction.length > 100_000) return yield* invalid("The correction exceeds the group text limit.");

        const added = yield* addEntry(sql, r, {
          discussionId: d.id,
          kind: "correction",
          text: correction,
          authorId: j.bot_id,
          workId: id,
          quoteId: entry,
          revision: 2,
        });

        entry = added.id;
        entrySeq = added.seq;
      } else {
        const [existing] = yield* sql<{
          seq: string;
        }>`SELECT cast(seq AS TEXT) AS seq FROM bot_room_entries WHERE id=${entry}`;

        entrySeq = existing?.seq ?? "";
      }

      yield* sql`UPDATE bot_room_jobs SET status='completed',entry_id=${entry} WHERE id=${id}`;

      if (entrySeq) yield* dispatchPendingReplies(sql, owner, r, d, j, { id: entry, seq: entrySeq }, now);
      yield* finishState(sql, r, d, j, true, now);
    }),
  );
}

export function roomFinishSource(owner: string, id: string, historical = false) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const j = yield* jobById(sql, owner, id);

      if (!j.entry_id || !["checking", "completed"].includes(j.status)) return;
      const { r, d } = yield* jobScope(sql, owner, j);

      if (!(yield* roomMaterialReadsCurrent(sql, owner, id))) return;

      const [run] = yield* sql<{
        configuration: BotRow["configuration"];
        worker_id: string;
        provider: Provider;
        profile_id: string;
        model: string;
        answer: string;
        created_at: string;
      }>`
    SELECT h.worker_id,h.provider,h.profile_id,h.model,e.text AS answer,e.created_at,b.configuration FROM bot_room_harness_runs h JOIN bots b ON b.id=${j.bot_id} AND b.owner_user_id=${owner}
    JOIN bot_room_entries e ON e.work_id=h.job_id AND e.kind='result' AND e.revision=1 JOIN workers w ON w.id=h.worker_id AND w.revoked_at IS NULL
    AND w.archived_at IS NULL AND (w.owner_user_id IS NULL OR w.owner_user_id=${owner}) WHERE h.job_id=${id}`.pipe(
        jsonRows(sql, "configuration"),
      );

      if (!run?.provider) return;

      if (!historical) {
        const configured = botConfiguration(run);

        if (
          configured.provider !== run.provider ||
          configured.model !== run.model ||
          configured.providerInstance !== run.profile_id ||
          (configured.workerId && configured.workerId !== run.worker_id)
        )
          return;
      }

      // Collect only evidence actually shared with this assignment. Opinions never receive sibling results here.
      const rows = yield* sql<{
        id: string;
        text: string;
        work_id: string | null;
        revision: number;
        author_bot_id: string | null;
        name: string | null;
      }>`SELECT e.id,e.text,e.work_id,e.revision,e.author_bot_id,m.name FROM (${roomJobVisibleEntries(sql, id)}) e LEFT JOIN bot_room_members m ON m.bot_id=e.author_bot_id AND m.room_id=e.room_id AND m.epoch=e.epoch
     WHERE kind IN ('result','correction','workspace_report') ORDER BY seq DESC LIMIT 21`;

      const evidence = [];

      // The checker receives published text. Files and receipt fields selected for this question
      // or relied on by the assignment stay in their source, even if they remain authorized.
      const omittedMaterials = yield* sql`SELECT 1 FROM room_material_reads WHERE job_id=${j.id}
        UNION ALL SELECT 1 FROM room_materials m JOIN bot_room_entries q ON q.id=${d.id}
        WHERE m.room_id=q.room_id AND m.epoch=q.epoch AND m.entry_id IN (q.id,q.quote_entry_id) LIMIT 1`;

      let partial = rows.length > 20 || omittedMaterials.length > 0;

      for (const row of rows.slice(0, 20)) {
        if (row.work_id && !(yield* roomMaterialReadsCurrent(sql, owner, row.work_id))) {
          partial = true;
          continue;
        }

        if (row.text.length > 8000) partial = true;
        const author = row.author_bot_id ? (row.name ?? "Bot") + " (" + row.author_bot_id + ")" : "Canopy";
        evidence.push({ id: row.id, text: author + ", revision " + row.revision + "\n" + row.text.slice(0, 8000) });
      }

      const snapshot = j.role === "synthesis" ? yield* savedSnapshot(sql, d.id, j.snapshot_revision) : undefined;

      const admitted = new Set(evidence.map((e) => e.id));

      const context = snapshot
        ? "Frozen sources and missing contributors: " +
          JSON.stringify({
            sources: snapshot.sources.filter((source) => admitted.has(source.entryId)),
            missing: snapshot.missing,
          })
        : "";

      return {
        roomId: r.id,
        epoch: r.epoch,
        botId: j.bot_id,
        workerId: run.worker_id,
        provider: run.provider,
        profileId: run.profile_id,
        model: run.model,
        role: j.role,
        request: j.prompt,
        context,
        answer: run.answer,
        evidence: evidence.reverse(),
        partial,
        deadlineMs: j.role === "synthesis" ? Date.parse(run.created_at) + 30_000 : d.deadline_ms,
      };
    }).pipe(Effect.catchIf(isDenied, () => Effect.succeed(undefined))),
  );
}
