import { Effect } from "effect";
import {
  audience,
  invalid,
  isDenied,
  MAX_REPLY_TARGETS,
  normalizedIds,
  requestReceipt,
  roomJobAuthority,
  transaction,
  type DiscussionRow,
  type JobRow,
  type RoomRow,
  type RoomSql,
} from "./access.ts";
import { enqueue } from "./discussion.ts";
import { inheritRoomMaterialReads, roomMaterialReadsCurrent } from "./room-material-access.ts";

/** Record bot-to-bot follow-up targets requested by a running assignment. Dispatched only on settlement. */
export function requestRoomReply(
  owner: string,
  jobId: string,
  callId: string,
  botIds: readonly string[],
  now = Date.now(),
) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const targets = normalizedIds(botIds);
      const receipt = yield* requestReceipt(sql, owner, "room_reply", callId, JSON.stringify([jobId, targets]));

      if (receipt.prior) return { status: "requested" as const, bot_ids: targets };
      const { r, group, d, j } = yield* roomJobAuthority(sql, owner, jobId);

      if (
        d.mode !== "opinions" ||
        (j.role !== "opinion" && j.role !== "reply") ||
        d.status !== "collecting" ||
        now >= d.deadline_ms ||
        j.reply_budget <= 0
      )
        return yield* invalid("Follow-up replies are closed for this discussion.");

      if (!(yield* roomMaterialReadsCurrent(sql, owner, jobId))) return yield* invalid("Material access changed.");

      if (
        !targets.length ||
        targets.length > MAX_REPLY_TARGETS ||
        targets.some((bot) => bot === j.bot_id || !group.some((member) => member.bot_id === bot))
      )
        return yield* invalid(
          `Choose 1 to ${MAX_REPLY_TARGETS} other current group members by their botId from members.`,
        );

      const existing = yield* sql<{ target_bot_id: string }>`SELECT target_bot_id FROM bot_room_reply_intents
        WHERE job_id=${jobId} ORDER BY rowid`;

      const combined = normalizedIds([...existing.map((row) => row.target_bot_id), ...targets]);

      if (combined.length > MAX_REPLY_TARGETS)
        return yield* invalid(`You can request replies from at most ${MAX_REPLY_TARGETS} group members per turn.`);

      for (const target of targets)
        yield* sql`INSERT OR IGNORE INTO bot_room_reply_intents(job_id,target_bot_id) VALUES(${jobId},${target})`;

      yield* receipt.save(r.id, jobId);

      return { status: "requested" as const, bot_ids: targets };
    }),
  );
}

/** Enqueue or coalesce peer replies after an assignment's authoritative message is published. */
export function dispatchPendingReplies(
  sql: RoomSql,
  owner: string,
  r: RoomRow,
  d: DiscussionRow,
  j: JobRow,
  entry: { id: string; seq: string },
  now: number,
) {
  return Effect.gen(function* () {
    const intents = yield* sql<{ target_bot_id: string }>`SELECT target_bot_id FROM bot_room_reply_intents
      WHERE job_id=${j.id} ORDER BY rowid`;

    if (!intents.length) return;
    yield* sql`DELETE FROM bot_room_reply_intents WHERE job_id=${j.id}`;

    if (
      d.mode !== "opinions" ||
      (j.role !== "opinion" && j.role !== "reply") ||
      d.status !== "collecting" ||
      now >= d.deadline_ms ||
      d.max_follow_up_turns <= 0
    )
      return;

    const group = yield* audience(sql, owner, r).pipe(Effect.catchIf(isDenied, () => Effect.succeed(undefined)));

    if (!group) return;

    const [question] = yield* sql<{ text: string }>`SELECT text FROM bot_room_entries WHERE id=${d.id}`;
    const prompt = question?.text ?? j.prompt;

    const [counts] = yield* sql<{
      total: number;
    }>`SELECT count(*) AS total FROM bot_room_jobs WHERE discussion_id=${d.id} AND role='reply'`;

    let used = counts?.total ?? 0;

    for (const { target_bot_id: target } of intents) {
      if (target === j.bot_id || !group.some((member) => member.bot_id === target)) continue;

      const [queued] = yield* sql<{ id: string }>`SELECT id FROM bot_room_jobs
        WHERE discussion_id=${d.id} AND bot_id=${target} AND role='reply' AND status='queued' LIMIT 1`;

      let targetJobId = queued?.id;

      if (!targetJobId) {
        if (used >= d.max_follow_up_turns) continue;
        targetJobId = yield* enqueue(sql, r, d, target, "reply", prompt, entry.seq, 0, 0);
        used++;
      }

      yield* sql`INSERT OR IGNORE INTO bot_room_reply_triggers(job_id,source_entry_id,source_job_id)
        VALUES(${targetJobId},${entry.id},${j.id})`;
      yield* inheritRoomMaterialReads(sql, owner, targetJobId, [j.id]);
    }
  });
}

export function replyTriggerEntryIds(sql: RoomSql, jobId: string) {
  return sql<{ source_entry_id: string }>`SELECT source_entry_id FROM bot_room_reply_triggers
    WHERE job_id=${jobId} ORDER BY rowid`.pipe(Effect.map((rows) => rows.map((row) => row.source_entry_id)));
}

export function latestReplyTriggerEntryId(sql: RoomSql, jobId: string) {
  return sql<{ source_entry_id: string }>`SELECT source_entry_id FROM bot_room_reply_triggers
    WHERE job_id=${jobId} ORDER BY rowid DESC LIMIT 1`.pipe(Effect.map((rows) => rows[0]?.source_entry_id));
}
