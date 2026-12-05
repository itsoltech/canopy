import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { completeRoomCheck, roomFinishSource } from "../bot-rooms/execution.ts";
import { botFinishSource, publishBotFinish } from "./bot-source.ts";
import { threadFinishSource, publishThreadFinish, verifyThreadFinish } from "./thread-source.ts";
import type { FinishRow, FinishSource } from "./types.ts";

export function finishSource(sql: SqlClient.SqlClient, job: FinishRow, historical = false) {
  return Effect.gen(function* () {
    if (job.kind === "bot") return yield* botFinishSource(sql, job, historical);

    if (job.kind === "thread") return yield* threadFinishSource(sql, job.owner_user_id, job.source_id, { historical });
    const room = yield* roomFinishSource(job.owner_user_id, job.source_id, historical);

    if (
      !room ||
      room.role === "consult" ||
      room.roomId !== job.scope_id ||
      room.botId !== job.actor_id ||
      room.projectId !== job.project_id
    )
      return;

    return {
      workerId: room.workerId,
      provider: room.provider,
      profileId: room.profileId,
      model: room.model,
      request: room.request,
      context: room.context,
      answer: room.answer,
      evidence: room.evidence,
      partial: room.partial,
      deadlineMs: room.deadlineMs,
      revision: JSON.stringify([room.epoch, room.botId, room.roomId]),
    } satisfies FinishSource;
  });
}

export function publishFinish(sql: SqlClient.SqlClient, job: FinishRow, text: string) {
  return Effect.gen(function* () {
    if (job.kind === "room") yield* completeRoomCheck(job.owner_user_id, job.source_id, text);
    else if (job.kind === "thread") return yield* publishThreadFinish(sql, job.owner_user_id, job.source_id, text);
    else yield* publishBotFinish(sql, job, text);

    return undefined;
  });
}

export function verifyFinish(sql: SqlClient.SqlClient, job: FinishRow, evidenceId: string) {
  return Effect.gen(function* () {
    if (job.kind === "thread") return yield* verifyThreadFinish(sql, job.owner_user_id, job.source_id, evidenceId);

    if (job.kind === "bot") {
      const source = yield* botFinishSource(sql, job);

      return source?.evidence.find((e) => e.id === evidenceId && e.verify)?.text;
    }

    return undefined;
  });
}
