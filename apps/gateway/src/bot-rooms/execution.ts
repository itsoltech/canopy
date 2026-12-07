import { Effect } from "effect";
import {
  audience,
  idsFromJson,
  invalid,
  jobById,
  normalizedIds,
  requestReceipt,
  roomJobAuthority,
  transaction,
  type JobRow,
  type RoomRow,
  type RoomSql,
} from "./access.ts";
import { addEntry, closeCollection, enqueue, linkedOwnerAnswer, maybeClose } from "./discussion.ts";
import { roomWorkspaceGrant } from "./thread-delegation-store.ts";
import { jobHistory } from "./history.ts";
import { roomMaterialReadsCurrent, inheritRoomMaterialReads } from "./room-material-access.ts";
import { replyTriggerEntryIds } from "./replies.ts";
import { ownerModule } from "../store/module-access.ts";

export { readRoomHistoryPage } from "./history.ts";

export { requestRoomReply } from "./replies.ts";

export { completeRoomCheck, settleRoomJob, roomFinishSource } from "./results.ts";

function jobView(j: JobRow) {
  return {
    id: j.id,
    botId: j.bot_id,
    roomId: j.room_id,
    epoch: j.epoch,
    membershipId: j.membership_id,
    discussionId: j.discussion_id,
    role: j.role,
    throughSeq: BigInt(j.through_seq),
  };
}

export type RoomJob = ReturnType<typeof jobView>;

function expire(sql: RoomSql, owner: string, now: number) {
  return Effect.gen(function* () {
    const due = yield* sql<{
      id: string;
      room_id: string;
    }>`SELECT d.id,d.room_id FROM bot_room_discussions d JOIN bot_rooms r ON r.id=d.room_id
     WHERE r.owner_user_id=${owner} AND d.status='collecting' AND d.deadline_ms<=${now} AND d.epoch=r.epoch`;

    for (const d of due) {
      const [current] = yield* sql<
        import("./access.ts").DiscussionRow
      >`SELECT * FROM bot_room_discussions WHERE id=${d.id}`;

      const [r] = yield* sql<RoomRow>`SELECT * FROM bot_rooms WHERE id=${d.room_id}`;

      if (r && current) yield* closeCollection(sql, r, current);
    }
  });
}

export function sweepRoomJobs(owner: string, now = Date.now()) {
  return transaction((sql) => expire(sql, owner, now));
}

export function activeRoomJobs(owner: string) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const live = yield* sql<{
        id: string;
      }>`SELECT j.id FROM bot_room_jobs j JOIN bot_rooms r ON r.id=j.room_id
   WHERE j.status='running' AND r.owner_user_id=${owner} ORDER BY j.created_at,j.id`;

      const result: RoomJob[] = [];

      for (const row of live) {
        const j = yield* jobById(sql, owner, row.id);
        result.push(jobView(j));
      }

      return result;
    }),
  );
}

export function claimRoomJobs(owner: string, limit: number, now = Date.now()) {
  return transaction((sql) =>
    Effect.gen(function* () {
      yield* expire(sql, owner, now);
      const result: RoomJob[] = [];

      for (let i = 0; i < Math.min(32, limit); i++) {
        const [row] = yield* sql<{ id: string }>`SELECT j.id FROM bot_room_jobs j JOIN bot_rooms r ON r.id=j.room_id
       WHERE j.status='queued' AND r.owner_user_id=${owner} AND ${ownerModule(sql, owner, "bots")}
       AND NOT EXISTS(SELECT 1 FROM bot_room_jobs other WHERE other.bot_id=j.bot_id AND (other.status='running' OR
         (other.status='queued' AND (other.created_at,other.id)<(j.created_at,j.id))))
       AND (SELECT count(*) FROM bot_room_jobs other WHERE other.room_id=r.id AND other.status='running')<2
       AND (j.role!='reply' OR NOT EXISTS(SELECT 1 FROM bot_room_jobs peer WHERE peer.discussion_id=j.discussion_id
         AND peer.id!=j.id AND (peer.status IN ('running','checking') OR (peer.role='opinion' AND peer.status='queued'))))
       AND NOT EXISTS(SELECT 1 FROM bot_turns t WHERE t.bot_id=j.bot_id AND (t.status IN ('running','waiting')
        OR (t.status='queued' AND (t.created_at,t.id)<=(j.created_at,j.id))))
       ORDER BY j.created_at,j.id LIMIT 1`;

        if (!row) break;
        const j = yield* jobById(sql, owner, row.id);
        const [r] = yield* sql<RoomRow>`SELECT * FROM bot_rooms WHERE id=${j.room_id}`;

        if (!r) break;

        const authorized = yield* Effect.gen(function* () {
          if (r.archived || r.epoch !== j.epoch) return false;
          const group = yield* audience(sql, owner, r);

          if (!group.some((m) => m.id === j.membership_id && m.bot_id === j.bot_id)) return false;

          return yield* roomMaterialReadsCurrent(sql, owner, j.id);
        }).pipe(
          Effect.catchIf(
            (error) => error.name === "Invalid" || error.name === "NotFound",
            () => Effect.succeed(false),
          ),
        );

        if (!authorized) {
          yield* sql`UPDATE bot_room_jobs SET status='failed',detail='Group access changed.' WHERE id=${j.id}`;

          if (j.role === "synthesis")
            yield* sql`UPDATE bot_room_discussions SET status='partial' WHERE id=${j.discussion_id} AND status='synthesizing'`;
          else if (r.epoch === j.epoch) yield* maybeClose(sql, r, j.discussion_id, now);
          continue;
        }

        if (j.role === "reply") {
          const [counts] = yield* sql<{
            total: number;
            max_follow_up_turns: number;
          }>`SELECT (SELECT count(*) FROM bot_room_jobs WHERE discussion_id=${j.discussion_id} AND role='reply') AS total,
            d.max_follow_up_turns FROM bot_room_discussions d WHERE d.id=${j.discussion_id}`;

          const remaining = Math.max(0, (counts?.max_follow_up_turns ?? 0) - (counts?.total ?? 0));

          yield* sql`UPDATE bot_room_jobs SET status='running',through_seq=(SELECT last_seq FROM bot_rooms WHERE id=${r.id}),
            reply_budget=${remaining} WHERE id=${j.id}`;
          result.push(jobView(yield* jobById(sql, owner, j.id)));
        } else {
          yield* sql`UPDATE bot_room_jobs SET status='running' WHERE id=${j.id}`;
          result.push(jobView(j));
        }
      }

      return result;
    }),
  );
}

export function roomJobContext(owner: string, id: string, now = Date.now()) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const { j, group, d } = yield* roomJobAuthority(sql, owner, id);

      if (j.role !== "synthesis" && (now >= d.deadline_ms || d.status !== "collecting")) {
        const attempted = yield* sql`SELECT 1 FROM bot_room_harness_runs h JOIN worker_commands c ON c.id=h.command_id
          WHERE h.job_id=${id} AND c.status IN ('delivered','completed')`;

        if (!attempted.length) return yield* invalid("Collection closed before this assignment started.");
      }

      const packet = yield* jobHistory(sql, owner, j);

      if (!(yield* roomMaterialReadsCurrent(sql, owner, id))) return yield* invalid("Material access changed.");

      return {
        ...jobView(j),
        ...packet,
        mode: d.mode,
        remainingFollowUps: j.reply_budget,
        replyToEntryIds: j.role === "reply" ? yield* replyTriggerEntryIds(sql, j.id) : [],
        workspaceId:
          j.role === "reply"
            ? ""
            : ((yield* roomWorkspaceGrant(sql, owner, j.bot_id, d.workspace_id))?.workspaceId ?? ""),
        members: group.map((m) => ({ botId: m.bot_id, name: m.name })),
        consultantIds: d.mode === "consultation" && j.role === "lead" ? Array.from(idsFromJson(d.recipient_ids)) : [],
      };
    }),
  );
}

export type RoomJobContext = Effect.Success<ReturnType<typeof roomJobContext>>;

export function consultRoomJob(
  owner: string,
  id: string,
  call: string,
  root: string,
  requests: readonly { botId: string; question: string }[],
  now = Date.now(),
) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const receipt = yield* requestReceipt(sql, owner, "consult", call, JSON.stringify([id, root, requests]));

      // A delivered tool result may be replayed after its lead has already released the worker.
      if (receipt.prior) return receipt.prior.result_id;
      const { r, j, d } = yield* roomJobAuthority(sql, owner, id);

      if (
        j.role !== "lead" ||
        d.id !== root ||
        d.mode !== "consultation" ||
        d.status !== "collecting" ||
        now >= d.deadline_ms
      )
        return yield* invalid("Consultations are closed.");
      const targets = normalizedIds(requests.map((q) => q.botId));
      const pool = idsFromJson(d.recipient_ids);

      if (
        !targets.length ||
        targets.length !== requests.length ||
        targets.length > 2 ||
        requests.some((q) => !q.question.trim() || q.question.length > 8000) ||
        targets.some((bot) => bot === j.bot_id || !pool.includes(bot))
      )
        return yield* invalid("Choose up to two different authorized consultants and provide each question.");

      if (!(yield* roomMaterialReadsCurrent(sql, owner, id))) return yield* invalid("Material access changed.");

      for (const [index, bot] of targets.entries()) {
        const q = requests[index]!;

        const entry = yield* addEntry(sql, r, {
          discussionId: d.id,
          kind: "consultation",
          text: q.question,
          authorId: j.bot_id,
          workId: id,
          quoteId: d.id,
        });

        const jobId = yield* enqueue(sql, r, d, bot, "consult", q.question, entry.seq);
        yield* inheritRoomMaterialReads(sql, owner, jobId, [id]);
      }

      yield* sql`UPDATE bot_room_jobs SET status='completed',detail='Consultations requested.' WHERE id=${id}`;
      yield* receipt.save(r.id, d.id);

      return d.id;
    }),
  );
}

export function postRoomQuestion(owner: string, id: string, call: string, text: string, now = Date.now()) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const { r, j, d } = yield* roomJobAuthority(sql, owner, id);
      const receipt = yield* requestReceipt(sql, owner, "room_question", call, JSON.stringify([id, text]));

      if (receipt.prior) return receipt.prior.result_id;

      if (
        j.role !== "consult" ||
        d.status !== "collecting" ||
        now >= d.deadline_ms ||
        !text.trim() ||
        text.length > 8000
      )
        return yield* invalid("This assignment cannot ask a group question.");

      if (!(yield* roomMaterialReadsCurrent(sql, owner, id))) return yield* invalid("Material access changed.");

      if ((yield* sql`SELECT id FROM bot_room_entries WHERE work_id=${id} AND kind='question_to_owner'`).length)
        return yield* invalid("This consultant already asked a question.");

      const entry = yield* addEntry(sql, r, {
        discussionId: d.id,
        kind: "question_to_owner",
        text,
        authorId: j.bot_id,
        workId: id,
        quoteId: d.id,
      });

      yield* receipt.save(r.id, entry.id);

      return entry.id;
    }),
  );
}

export function readRoomAnswer(owner: string, id: string, entryId: string, now = Date.now()) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const { r, j, d } = yield* roomJobAuthority(sql, owner, id);

      if (d.status !== "collecting" || now >= d.deadline_ms) return yield* invalid("Collection closed.");

      if (!(yield* roomMaterialReadsCurrent(sql, owner, id))) return yield* invalid("Material access changed.");

      return yield* linkedOwnerAnswer(sql, r, j, entryId);
    }),
  );
}
